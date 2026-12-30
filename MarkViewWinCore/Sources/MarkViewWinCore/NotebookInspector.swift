import Foundation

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

/// Pure-Swift native Jupyter Notebook (`.ipynb`) parser.
public enum NotebookInspector {
    public static func parse(data: Data) -> ParsedNotebook? {
        guard let root = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let rawCells = root["cells"] as? [[String: Any]] else {
            return nil
        }

        let meta = root["metadata"] as? [String: Any]
        let kernelspec = meta?["kernelspec"] as? [String: Any]
        let langInfo = meta?["language_info"] as? [String: Any]
        let kernelName = (kernelspec?["display_name"] as? String) ?? (kernelspec?["name"] as? String) ?? "Jupyter"
        let language = (langInfo?["name"] as? String) ?? (kernelspec?["language"] as? String) ?? "python"

        var cells: [NotebookCell] = []
        for (idx, cell) in rawCells.enumerated() {
            let type = (cell["cell_type"] as? String) ?? "code"
            let execCount = cell["execution_count"] as? Int
            let source = joinStringOrArray(cell["source"])

            var outputs: [NotebookOutputItem] = []
            if let rawOutputs = cell["outputs"] as? [[String: Any]] {
                for (oIdx, out) in rawOutputs.enumerated() {
                    let outType = (out["output_type"] as? String) ?? ""
                    let oid = "\(idx)-o-\(oIdx)"
                    switch outType {
                    case "stream":
                        let name = (out["name"] as? String) ?? "stdout"
                        let text = joinStringOrArray(out["text"])
                        if !text.isEmpty {
                            outputs.append(NotebookOutputItem(id: oid, kind: "stream", name: name, text: text, mimeType: nil, base64Data: nil))
                        }
                    case "execute_result", "display_data":
                        if let dataDict = out["data"] as? [String: Any] {
                            if let pngB64 = dataDict["image/png"] as? String {
                                outputs.append(NotebookOutputItem(id: oid + "-png", kind: "image", name: "image/png", text: "", mimeType: "image/png", base64Data: pngB64.components(separatedBy: .whitespacesAndNewlines).joined()))
                            } else if let jpgB64 = dataDict["image/jpeg"] as? String {
                                outputs.append(NotebookOutputItem(id: oid + "-jpg", kind: "image", name: "image/jpeg", text: "", mimeType: "image/jpeg", base64Data: jpgB64.components(separatedBy: .whitespacesAndNewlines).joined()))
                            } else if let plain = dataDict["text/plain"] {
                                let txt = joinStringOrArray(plain)
                                if !txt.isEmpty {
                                    outputs.append(NotebookOutputItem(id: oid + "-txt", kind: "text", name: "result", text: txt, mimeType: "text/plain", base64Data: nil))
                                }
                            }
                        }
                    case "error":
                        let ename = (out["ename"] as? String) ?? "Error"
                        let evalue = (out["evalue"] as? String) ?? ""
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

    private static func joinStringOrArray(_ value: Any?) -> String {
        if let s = value as? String { return s }
        if let arr = value as? [String] { return arr.joined() }
        return ""
    }
}
