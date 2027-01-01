import FoundationEssentials

public struct NotebookOutputItem: Identifiable, Sendable, Codable {
    public let id: String
    public let kind: String // "stream", "text", "image", "error"
    public let name: String
    public let text: String
    public let mimeType: String?
    public let base64Data: String?
}

public struct NotebookCell: Identifiable, Sendable, Codable {
    public let id: String
    public let cellType: String // "markdown", "code", "raw"
    public let executionCount: Int?
    public let source: String
    public let outputs: [NotebookOutputItem]
}

public struct ParsedNotebook: Sendable, Codable {
    public let kernelName: String
    public let language: String
    public let cells: [NotebookCell]
}

/// Pure-Swift native Jupyter Notebook (`.ipynb`) parser (FoundationEssentials only).
public enum NotebookInspector {
    public static func parse(data: Data) -> ParsedNotebook? {
        guard let rootVal = try? JSONDecoder().decode(MiniJSON.self, from: data),
              let root = rootVal.objectValue,
              let rawCells = root["cells"]?.arrayValue else {
            return nil
        }

        let meta = root["metadata"]?.objectValue
        let kernelspec = meta?["kernelspec"]?.objectValue
        let langInfo = meta?["language_info"]?.objectValue
        let kernelName = kernelspec?["display_name"]?.stringValue ?? kernelspec?["name"]?.stringValue ?? "Jupyter"
        let language = langInfo?["name"]?.stringValue ?? kernelspec?["language"]?.stringValue ?? "python"

        var cells: [NotebookCell] = []
        for (idx, cellVal) in rawCells.enumerated() {
            guard let cell = cellVal.objectValue else { continue }
            let type = cell["cell_type"]?.stringValue ?? "code"
            let execCount = cell["execution_count"]?.intValue
            let source = joinStringOrArray(cell["source"])

            var outputs: [NotebookOutputItem] = []
            if let rawOutputs = cell["outputs"]?.arrayValue {
                for (oIdx, outVal) in rawOutputs.enumerated() {
                    guard let out = outVal.objectValue else { continue }
                    let outType = out["output_type"]?.stringValue ?? ""
                    let oid = "\(idx)-o-\(oIdx)"
                    switch outType {
                    case "stream":
                        let name = out["name"]?.stringValue ?? "stdout"
                        let text = joinStringOrArray(out["text"])
                        if !text.isEmpty {
                            outputs.append(NotebookOutputItem(id: oid, kind: "stream", name: name, text: text, mimeType: nil, base64Data: nil))
                        }
                    case "execute_result", "display_data":
                        if let dataDict = out["data"]?.objectValue {
                            if let pngB64 = dataDict["image/png"]?.stringValue {
                                let cleaned = String(pngB64.filter { !$0.isWhitespace && !$0.isNewline })
                                outputs.append(NotebookOutputItem(id: oid + "-png", kind: "image", name: "image/png", text: "", mimeType: "image/png", base64Data: cleaned))
                            } else if let jpgB64 = dataDict["image/jpeg"]?.stringValue {
                                let cleaned = String(jpgB64.filter { !$0.isWhitespace && !$0.isNewline })
                                outputs.append(NotebookOutputItem(id: oid + "-jpg", kind: "image", name: "image/jpeg", text: "", mimeType: "image/jpeg", base64Data: cleaned))
                            } else if let plain = dataDict["text/plain"] {
                                let txt = joinStringOrArray(plain)
                                if !txt.isEmpty {
                                    outputs.append(NotebookOutputItem(id: oid + "-txt", kind: "text", name: "result", text: txt, mimeType: "text/plain", base64Data: nil))
                                }
                            }
                        }
                    case "error":
                        let ename = out["ename"]?.stringValue ?? "Error"
                        let evalue = out["evalue"]?.stringValue ?? ""
                        outputs.append(NotebookOutputItem(id: oid, kind: "error", name: ename, text: evalue, mimeType: nil, base64Data: nil))
                    default:
                        break
                    }
                }
            }

            cells.append(NotebookCell(
                id: "cell-\(idx)",
                cellType: type,
                executionCount: execCount,
                source: source,
                outputs: outputs
            ))
        }

        return ParsedNotebook(kernelName: kernelName, language: language, cells: cells)
    }

    private static func joinStringOrArray(_ value: MiniJSON?) -> String {
        guard let value else { return "" }
        if let s = value.stringValue { return s }
        if let arr = value.arrayValue { return arr.compactMap(\.stringValue).joined() }
        return ""
    }
}
