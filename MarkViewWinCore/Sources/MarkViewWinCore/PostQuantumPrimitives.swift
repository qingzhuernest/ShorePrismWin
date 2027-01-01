import FoundationEssentials

// MARK: - 1. NIST FIPS 202 Keccak-f[1600] Sponge (SHA3-256 / SHAKE-256 / Streaming Duplex AEAD)

public struct KeccakSponge: Sendable {
    public let rate: Int
    private var state: [UInt64] = [UInt64](repeating: 0, count: 25)
    private var offset: Int = 0
    private var isSqueezing: Bool = false

    private static let rc: [UInt64] = [
        0x0000000000000001, 0x0000000000008082, 0x800000000000808A, 0x8000000080008000,
        0x000000000000808B, 0x0000000080000001, 0x8000000080008081, 0x8000000000008009,
        0x000000000000008A, 0x0000000000000088, 0x0000000080008009, 0x000000008000000A,
        0x000000008000808B, 0x800000000000008B, 0x8000000000008089, 0x8000000000008003,
        0x8000000000008002, 0x8000000000000080, 0x000000000000800A, 0x800000008000000A,
        0x8000000080008081, 0x8000000000008080, 0x0000000080000001, 0x8000000080008008
    ]

    private static let rotOffsets: [Int] = [
        0,  1, 62, 28, 27,
        36, 44,  6, 55, 20,
        3, 10, 43, 25, 39,
        41, 45, 15, 21,  8,
        18,  2, 61, 56, 14
    ]

    public init(rate: Int = 136) {
        self.rate = rate
    }

    public mutating func absorb(_ data: Data) {
        precondition(!isSqueezing, "Cannot absorb after finalizing into squeeze phase")
        data.withUnsafeBytes { raw in
            guard let ptr = raw.bindMemory(to: UInt8.self).baseAddress else { return }
            var i = 0
            let n = data.count
            while i < n {
                if offset == 0 && (n - i) >= rate {
                    let lanes = rate / 8
                    for l in 0..<lanes {
                        let base = i + l * 8
                        let word = UInt64(ptr[base])
                            | (UInt64(ptr[base + 1]) << 8)
                            | (UInt64(ptr[base + 2]) << 16)
                            | (UInt64(ptr[base + 3]) << 24)
                            | (UInt64(ptr[base + 4]) << 32)
                            | (UInt64(ptr[base + 5]) << 40)
                            | (UInt64(ptr[base + 6]) << 48)
                            | (UInt64(ptr[base + 7]) << 56)
                        state[l] ^= word
                    }
                    keccakF1600()
                    i += rate
                } else {
                    let take = min(rate - offset, n - i)
                    for k in 0..<take {
                        let pos = offset + k
                        state[pos >> 3] ^= UInt64(ptr[i + k]) << ((pos & 7) << 3)
                    }
                    offset += take
                    i += take
                    if offset == rate {
                        keccakF1600()
                        offset = 0
                    }
                }
            }
        }
    }

    public mutating func absorbFile(url: URL) throws {
        let mapped = try MappedFile(url: url)
        let bufSize = 262_144
        var pos: Int64 = 0
        while pos < mapped.fileSize {
            let chunk = mapped.readBytes(offset: pos, length: bufSize)
            if chunk.isEmpty { break }
            absorb(chunk)
            pos += Int64(chunk.count)
        }
    }

    public mutating func finalize(domainSeparator: UInt8 = 0x1F) {
        guard !isSqueezing else { return }
        state[offset >> 3] ^= UInt64(domainSeparator) << ((offset & 7) << 3)
        state[(rate - 1) >> 3] ^= UInt64(0x80) << (((rate - 1) & 7) << 3)
        keccakF1600()
        offset = 0
        isSqueezing = true
    }

    public mutating func squeeze(count: Int) -> Data {
        if !isSqueezing { finalize(domainSeparator: 0x1F) }
        var out = Data(count: count)
        out.withUnsafeMutableBytes { raw in
            guard let dst = raw.bindMemory(to: UInt8.self).baseAddress else { return }
            var produced = 0
            while produced < count {
                if offset == rate {
                    keccakF1600()
                    offset = 0
                }
                let avail = min(rate - offset, count - produced)
                for k in 0..<avail {
                    let pos = offset + k
                    dst[produced + k] = UInt8((state[pos >> 3] >> ((pos & 7) << 3)) & 0xFF)
                }
                offset += avail
                produced += avail
            }
        }
        return out
    }

    public static func sha3_256(_ data: Data) -> Data {
        var s = KeccakSponge(rate: 136)
        s.absorb(data)
        s.finalize(domainSeparator: 0x06)
        return s.squeeze(count: 32)
    }

    public static func shake256(_ data: Data, outputLength: Int) -> Data {
        var s = KeccakSponge(rate: 136)
        s.absorb(data)
        s.finalize(domainSeparator: 0x1F)
        return s.squeeze(count: outputLength)
    }

    @inline(__always)
    private static func rotl64(_ x: UInt64, _ n: Int) -> UInt64 {
        n == 0 ? x : ((x << n) | (x >> (64 - n)))
    }

    private mutating func keccakF1600() {
        var c = [UInt64](repeating: 0, count: 5)
        var b = [UInt64](repeating: 0, count: 25)
        for round in 0..<24 {
            for x in 0..<5 {
                c[x] = state[x] ^ state[x + 5] ^ state[x + 10] ^ state[x + 15] ^ state[x + 20]
            }
            for x in 0..<5 {
                let d = c[(x + 4) % 5] ^ Self.rotl64(c[(x + 1) % 5], 1)
                state[x] ^= d; state[x + 5] ^= d; state[x + 10] ^= d; state[x + 15] ^= d; state[x + 20] ^= d
            }
            for y in 0..<5 {
                for x in 0..<5 {
                    let idx = x + 5 * y
                    b[y + 5 * ((2 * x + 3 * y) % 5)] = Self.rotl64(state[idx], Self.rotOffsets[idx])
                }
            }
            for y in 0..<5 {
                let row = 5 * y
                let b0 = b[row], b1 = b[row + 1], b2 = b[row + 2], b3 = b[row + 3], b4 = b[row + 4]
                state[row]     = b0 ^ ((~b1) & b2)
                state[row + 1] = b1 ^ ((~b2) & b3)
                state[row + 2] = b2 ^ ((~b3) & b4)
                state[row + 3] = b3 ^ ((~b4) & b0)
                state[row + 4] = b4 ^ ((~b0) & b1)
            }
            state[0] ^= Self.rc[round]
        }
    }
}

public func constantTimeEqual(_ a: Data, _ b: Data) -> Bool {
    guard a.count == b.count else { return false }
    var diff: UInt8 = 0
    for (x, y) in zip(a, b) { diff |= (x ^ y) }
    return diff == 0
}
