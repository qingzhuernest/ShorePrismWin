import FoundationEssentials

/// Zero-dependency pure-Swift RFC-1951 (DEFLATE) & RFC-1952 (GZIP) decompressor
/// so ZIP, DOCX, XLSX, PPTX, EPUB, and GZIP work natively on Windows without external zlib DLLs.
public enum PureSwiftInflate {
    private struct HuffmanTree {
        var counts: [Int]
        var symbols: [UInt16]

        init(lengths: [Int]) {
            var count = [Int](repeating: 0, count: 16)
            for l in lengths where l > 0 && l < 16 {
                count[l] += 1
            }
            var offs = [Int](repeating: 0, count: 16)
            var sum = 0
            for bits in 1..<16 {
                offs[bits] = sum
                sum += count[bits]
            }
            var sym = [UInt16](repeating: 0, count: max(sum, 1))
            for (i, l) in lengths.enumerated() where l > 0 && l < 16 {
                sym[offs[l]] = UInt16(i)
                offs[l] += 1
            }
            self.counts = count
            self.symbols = sym
        }
    }

    private struct BitReader {
        let bytes: [UInt8]
        var bytePos: Int = 0
        var bitBuf: UInt64 = 0
        var bitCount: Int = 0

        mutating func ensure(_ n: Int) -> Bool {
            while bitCount < n {
                guard bytePos < bytes.count else { return false }
                bitBuf |= UInt64(bytes[bytePos]) << UInt64(bitCount)
                bytePos += 1
                bitCount += 8
            }
            return true
        }

        mutating func readBits(_ n: Int) -> Int? {
            guard n > 0 else { return 0 }
            guard ensure(n) else { return nil }
            let val = Int(bitBuf & ((UInt64(1) << UInt64(n)) - 1))
            bitBuf >>= UInt64(n)
            bitCount -= n
            return val
        }

        mutating func alignToByte() {
            let drop = bitCount & 7
            bitBuf >>= UInt64(drop)
            bitCount -= drop
        }

        mutating func readUInt16Aligned() -> UInt16? {
            alignToByte()
            guard let lo = readBits(8), let hi = readBits(8) else { return nil }
            return UInt16(lo) | (UInt16(hi) << 8)
        }

        mutating func decode(_ tree: HuffmanTree) -> Int? {
            var code = 0
            var first = 0
            var index = 0
            for len in 1...15 {
                guard let bit = readBits(1) else { return nil }
                code |= bit
                let count = tree.counts[len]
                if code - count < first {
                    let symIdx = index + (code - first)
                    guard symIdx < tree.symbols.count else { return nil }
                    return Int(tree.symbols[symIdx])
                }
                index += count
                first = (first + count) << 1
                code <<= 1
            }
            return nil
        }
    }

    private static let fixedLitTree: HuffmanTree = {
        var lengths = [Int](repeating: 0, count: 288)
        for i in 0...143 { lengths[i] = 8 }
        for i in 144...255 { lengths[i] = 9 }
        for i in 256...279 { lengths[i] = 7 }
        for i in 280...287 { lengths[i] = 8 }
        return HuffmanTree(lengths: lengths)
    }()

    private static let fixedDistTree: HuffmanTree = {
        HuffmanTree(lengths: [Int](repeating: 5, count: 32))
    }()

    private static let lenBase: [Int] = [
        3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31,
        35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258
    ]
    private static let lenExtra: [Int] = [
        0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2,
        3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0
    ]
    private static let distBase: [Int] = [
        1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193,
        257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577
    ]
    private static let distExtra: [Int] = [
        0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6,
        7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13
    ]
    private static let codeLenOrder: [Int] = [
        16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15
    ]

    /// Inflates raw RFC-1951 DEFLATE bytes (used inside ZIP entries and GZIP bodies).
    public static func inflateRaw(_ data: Data, maxOutputBytes: Int = 64 * 1024 * 1024) -> Data? {
        guard !data.isEmpty else { return Data() }
        var reader = BitReader(bytes: [UInt8](data))
        var out: [UInt8] = []
        out.reserveCapacity(min(data.count * 3, min(maxOutputBytes, 4 * 1024 * 1024)))

        var isFinal = false
        while !isFinal {
            guard let bfinal = reader.readBits(1),
                  let btype = reader.readBits(2) else {
                return out.isEmpty ? nil : Data(out)
            }
            isFinal = (bfinal != 0)

            if btype == 0 {
                // Stored uncompressed block
                guard let len = reader.readUInt16Aligned(),
                      let nlen = reader.readUInt16Aligned(),
                      (len ^ nlen) == 0xFFFF else {
                    return out.isEmpty ? nil : Data(out)
                }
                let count = Int(len)
                for _ in 0..<count {
                    guard let b = reader.readBits(8) else { break }
                    out.append(UInt8(b))
                    if out.count >= maxOutputBytes { return Data(out) }
                }
            } else if btype == 1 || btype == 2 {
                let litTree: HuffmanTree
                let distTree: HuffmanTree

                if btype == 1 {
                    litTree = fixedLitTree
                    distTree = fixedDistTree
                } else {
                    guard let hlitRaw = reader.readBits(5),
                          let hdistRaw = reader.readBits(5),
                          let hclenRaw = reader.readBits(4) else {
                        return out.isEmpty ? nil : Data(out)
                    }
                    let hlit = hlitRaw + 257
                    let hdist = hdistRaw + 1
                    let hclen = hclenRaw + 4

                    var clLengths = [Int](repeating: 0, count: 19)
                    for i in 0..<hclen {
                        guard let l = reader.readBits(3) else { return nil }
                        clLengths[codeLenOrder[i]] = l
                    }
                    let clTree = HuffmanTree(lengths: clLengths)

                    var lengths = [Int](repeating: 0, count: hlit + hdist)
                    var idx = 0
                    while idx < lengths.count {
                        guard let sym = reader.decode(clTree) else { return nil }
                        if sym < 16 {
                            lengths[idx] = sym
                            idx += 1
                        } else if sym == 16 {
                            guard idx > 0, let rep = reader.readBits(2) else { return nil }
                            let val = lengths[idx - 1]
                            let count = 3 + rep
                            for _ in 0..<count where idx < lengths.count {
                                lengths[idx] = val
                                idx += 1
                            }
                        } else if sym == 17 {
                            guard let rep = reader.readBits(3) else { return nil }
                            let count = 3 + rep
                            for _ in 0..<count where idx < lengths.count {
                                lengths[idx] = 0
                                idx += 1
                            }
                        } else if sym == 18 {
                            guard let rep = reader.readBits(7) else { return nil }
                            let count = 11 + rep
                            for _ in 0..<count where idx < lengths.count {
                                lengths[idx] = 0
                                idx += 1
                            }
                        } else {
                            return nil
                        }
                    }

                    litTree = HuffmanTree(lengths: Array(lengths[0..<hlit]))
                    distTree = HuffmanTree(lengths: Array(lengths[hlit..<(hlit + hdist)]))
                }

                while true {
                    guard let sym = reader.decode(litTree) else {
                        return out.isEmpty ? nil : Data(out)
                    }
                    if sym < 256 {
                        out.append(UInt8(sym))
                        if out.count >= maxOutputBytes { return Data(out) }
                    } else if sym == 256 {
                        break
                    } else {
                        let lenIdx = sym - 257
                        guard lenIdx >= 0 && lenIdx < lenBase.count,
                              let extraLen = reader.readBits(lenExtra[lenIdx]),
                              let distSym = reader.decode(distTree),
                              distSym >= 0 && distSym < distBase.count,
                              let extraDist = reader.readBits(distExtra[distSym]) else {
                            return out.isEmpty ? nil : Data(out)
                        }
                        let length = lenBase[lenIdx] + extraLen
                        let distance = distBase[distSym] + extraDist
                        guard distance > 0 && distance <= out.count else {
                            return out.isEmpty ? nil : Data(out)
                        }
                        for _ in 0..<length {
                            out.append(out[out.count - distance])
                            if out.count >= maxOutputBytes { return Data(out) }
                        }
                    }
                }
            } else {
                return out.isEmpty ? nil : Data(out)
            }
        }
        return Data(out)
    }

    /// Decompresses an RFC-1952 GZIP stream (`.gz` / `.svgz` / `.tar.gz` prefix).
    public static func gunzip(_ data: Data, maxOutputBytes: Int = 64 * 1024 * 1024) -> Data? {
        let bytes = [UInt8](data)
        guard bytes.count >= 10, bytes[0] == 0x1F, bytes[1] == 0x8B, bytes[2] == 0x08 else {
            return nil
        }
        let flg = bytes[3]
        var pos = 10
        // FEXTRA
        if (flg & 0x04) != 0 {
            guard pos + 2 <= bytes.count else { return nil }
            let xlen = Int(bytes[pos]) | (Int(bytes[pos + 1]) << 8)
            pos += 2 + xlen
        }
        // FNAME
        if (flg & 0x08) != 0 {
            while pos < bytes.count && bytes[pos] != 0 { pos += 1 }
            pos += 1
        }
        // FCOMMENT
        if (flg & 0x10) != 0 {
            while pos < bytes.count && bytes[pos] != 0 { pos += 1 }
            pos += 1
        }
        // FHCRC
        if (flg & 0x02) != 0 {
            pos += 2
        }
        guard pos < bytes.count else { return nil }
        return inflateRaw(data.subdata(in: pos..<bytes.count), maxOutputBytes: maxOutputBytes)
    }
}
