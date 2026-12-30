using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Documents;
using Microsoft.UI.Xaml.Media;
using Windows.UI;

namespace ShorePrismApp.Services;

public enum SyntaxTokenKind
{
    Plain,
    Keyword,
    TypeName,
    String,
    Comment,
    Number,
    Attribute,
    Function
}

public sealed class SyntaxPalette
{
    public SolidColorBrush Keyword { get; } = new();
    public SolidColorBrush TypeName { get; } = new();
    public SolidColorBrush String { get; } = new();
    public SolidColorBrush Comment { get; } = new();
    public SolidColorBrush Number { get; } = new();
    public SolidColorBrush Attribute { get; } = new();
    public SolidColorBrush Function { get; } = new();

    public SyntaxPalette(bool isDark)
    {
        ApplyTheme(isDark);
    }

    public void ApplyTheme(bool isDark)
    {
        if (isDark)
        {
            // VS Code Dark+ harmonious Fluent Dark palette
            Keyword.Color = Color.FromArgb(255, 86, 156, 214);     // #569CD6
            TypeName.Color = Color.FromArgb(255, 78, 201, 176);    // #4EC9B0
            String.Color = Color.FromArgb(255, 206, 145, 120);     // #CE9178
            Comment.Color = Color.FromArgb(255, 106, 153, 85);     // #6A9955
            Number.Color = Color.FromArgb(255, 181, 206, 168);     // #B5CEA8
            Attribute.Color = Color.FromArgb(255, 197, 134, 192);  // #C586C0
            Function.Color = Color.FromArgb(255, 220, 220, 170);   // #DCDCAA
        }
        else
        {
            // VS Code Light+ harmonious Fluent Light palette
            Keyword.Color = Color.FromArgb(255, 0, 0, 255);        // #0000FF
            TypeName.Color = Color.FromArgb(255, 38, 127, 153);    // #267F99
            String.Color = Color.FromArgb(255, 163, 21, 21);       // #A31515
            Comment.Color = Color.FromArgb(255, 0, 128, 0);        // #008000
            Number.Color = Color.FromArgb(255, 9, 134, 88);        // #098658
            Attribute.Color = Color.FromArgb(255, 175, 0, 219);    // #AF00DB
            Function.Color = Color.FromArgb(255, 121, 94, 38);     // #795E26
        }
    }

    public Brush? BrushFor(SyntaxTokenKind kind) => kind switch
    {
        SyntaxTokenKind.Keyword => Keyword,
        SyntaxTokenKind.TypeName => TypeName,
        SyntaxTokenKind.String => String,
        SyntaxTokenKind.Comment => Comment,
        SyntaxTokenKind.Number => Number,
        SyntaxTokenKind.Attribute => Attribute,
        SyntaxTokenKind.Function => Function,
        _ => null
    };
}

public sealed record SyntaxLanguageSpec(
    string DisplayName,
    string Id,
    HashSet<string> Keywords,
    string? LineComment,
    string? BlockCommentStart,
    string? BlockCommentEnd,
    bool CaseInsensitiveKeywords = false,
    bool IsMarkup = false,
    bool IsKeyValue = false
);

/// <summary>
/// Fast zero-dependency native WinUI 3 syntax highlighter supporting 40+ programming, markup, and config languages.
/// </summary>
public static class NativeSyntaxHighlighter
{
    public static SyntaxLanguageSpec DetectLanguage(string filePath)
    {
        var name = Path.GetFileName(filePath).ToLowerInvariant();
        var ext = Path.GetExtension(filePath).TrimStart('.').ToLowerInvariant();

        if (name == "dockerfile") return ShellSpec("Dockerfile", "dockerfile");
        if (name == "makefile" || name == "cmakelists.txt") return ShellSpec("Makefile", "makefile");

        return ext switch
        {
            "swift" => SwiftSpec,
            "cs" => CSharpSpec,
            "c" or "h" or "cpp" or "cc" or "cxx" or "hpp" or "hh" or "m" or "mm" => CppSpec(ext is "c" or "h" ? "C" : "C++"),
            "py" or "pyw" or "pyi" => PythonSpec,
            "js" or "mjs" or "cjs" or "jsx" => JsTsSpec("JavaScript", "javascript"),
            "ts" or "tsx" or "mts" or "cts" => JsTsSpec("TypeScript", "typescript"),
            "rs" => RustSpec,
            "go" => GoSpec,
            "java" => JavaKotlinSpec("Java", "java"),
            "kt" or "kts" => JavaKotlinSpec("Kotlin", "kotlin"),
            "sql" => SqlSpec,
            "ps1" or "psm1" or "psd1" => PowerShellSpec,
            "sh" or "bash" or "zsh" or "fish" => ShellSpec("Shell", "shell"),
            "bat" or "cmd" => BatchSpec,
            "xml" or "xaml" or "csproj" or "fsproj" or "vbproj" or "props" or "targets" or "nuspec" or "svg" or "plist" or "config" or "manifest" => MarkupSpec(ext.ToUpperInvariant()),
            "html" or "htm" or "xhtml" => MarkupSpec("HTML"),
            "css" or "scss" or "less" => CssSpec(ext.ToUpperInvariant()),
            "json" or "jsonc" or "webmanifest" or "geojson" or "har" or "ipynb" => JsonSpec,
            "yml" or "yaml" => KeyValueSpec("YAML", "yaml", "#"),
            "toml" => KeyValueSpec("TOML", "toml", "#"),
            "ini" or "cfg" or "conf" or "env" or "properties" or "gitignore" => KeyValueSpec(L.S("配置文本", "Config"), "ini", "#"),
            "md" or "markdown" => MarkdownSpec,
            _ => PlainSpec
        };
    }

    public static List<List<(string Text, SyntaxTokenKind Kind)>> TokenizeLines(string[] lines, int maxLines, SyntaxLanguageSpec lang)
    {
        int cap = Math.Min(lines.Length, maxLines);
        var result = new List<List<(string, SyntaxTokenKind)>>(cap);
        if (lang.Id == "plain")
        {
            for (int i = 0; i < cap; i++) result.Add([(lines[i], SyntaxTokenKind.Plain)]);
            return result;
        }

        bool inBlockComment = false;
        for (int i = 0; i < cap; i++)
        {
            var tokens = lang.IsMarkup
                ? TokenizeMarkupLine(lines[i], ref inBlockComment)
                : lang.Id == "markdown"
                    ? TokenizeMarkdownLine(lines[i])
                    : lang.IsKeyValue
                        ? TokenizeKeyValueLine(lines[i], lang)
                        : TokenizeCodeLine(lines[i], lang, ref inBlockComment);
            result.Add(tokens);
        }
        return result;
    }

    public static void PopulateInlines(InlineCollection inlines, List<(string Text, SyntaxTokenKind Kind)> tokens, SyntaxPalette palette)
    {
        inlines.Clear();
        foreach (var (text, kind) in tokens)
        {
            if (string.IsNullOrEmpty(text)) continue;
            var run = new Run { Text = text };
            var brush = palette.BrushFor(kind);
            if (brush is not null) run.Foreground = brush;
            if (kind == SyntaxTokenKind.Comment) run.FontStyle = Windows.UI.Text.FontStyle.Italic;
            inlines.Add(run);
        }
    }

    private static List<(string, SyntaxTokenKind)> TokenizeCodeLine(string line, SyntaxLanguageSpec lang, ref bool inBlockComment)
    {
        var tokens = new List<(string, SyntaxTokenKind)>();
        int n = line.Length;
        int i = 0;
        var cmp = lang.CaseInsensitiveKeywords ? StringComparison.OrdinalIgnoreCase : StringComparison.Ordinal;

        void Emit(int start, int end, SyntaxTokenKind kind)
        {
            if (end <= start) return;
            var slice = line.Substring(start, end - start);
            if (tokens.Count > 0 && tokens[^1].Item2 == kind)
                tokens[^1] = (tokens[^1].Item1 + slice, kind);
            else
                tokens.Add((slice, kind));
        }

        while (i < n)
        {
            // Continue multi-line block comment
            if (inBlockComment && lang.BlockCommentEnd is not null)
            {
                int closeIdx = line.IndexOf(lang.BlockCommentEnd, i, StringComparison.Ordinal);
                if (closeIdx < 0)
                {
                    Emit(i, n, SyntaxTokenKind.Comment);
                    return tokens;
                }
                int end = closeIdx + lang.BlockCommentEnd.Length;
                Emit(i, end, SyntaxTokenKind.Comment);
                inBlockComment = false;
                i = end;
                continue;
            }

            // Start block comment
            if (lang.BlockCommentStart is not null && line.AsSpan(i).StartsWith(lang.BlockCommentStart, StringComparison.Ordinal))
            {
                int searchFrom = i + lang.BlockCommentStart.Length;
                int closeIdx = lang.BlockCommentEnd is not null ? line.IndexOf(lang.BlockCommentEnd, searchFrom, StringComparison.Ordinal) : -1;
                if (closeIdx < 0)
                {
                    Emit(i, n, SyntaxTokenKind.Comment);
                    inBlockComment = true;
                    return tokens;
                }
                int end = closeIdx + lang.BlockCommentEnd!.Length;
                Emit(i, end, SyntaxTokenKind.Comment);
                i = end;
                continue;
            }

            // Single-line comment
            if (lang.LineComment is not null && line.AsSpan(i).StartsWith(lang.LineComment, cmp))
            {
                Emit(i, n, SyntaxTokenKind.Comment);
                return tokens;
            }

            char c = line[i];

            // Strings ("...", '...', `...`)
            if (c is '"' or '\'' or '`')
            {
                if (c == '\'' && lang.Id == "rust" && i + 1 < n && (char.IsLetter(line[i + 1]) || line[i + 1] == '_'))
                {
                    // Rust lifetime 'a
                    int st = i;
                    i++;
                    while (i < n && (char.IsLetterOrDigit(line[i]) || line[i] == '_')) i++;
                    Emit(st, i, SyntaxTokenKind.Attribute);
                    continue;
                }
                int stStr = i;
                char quote = c;
                i++;
                while (i < n)
                {
                    if (line[i] == '\\' && i + 1 < n) { i += 2; continue; }
                    if (line[i] == quote) { i++; break; }
                    i++;
                }
                Emit(stStr, i, SyntaxTokenKind.String);
                continue;
            }

            // Attributes / Preprocessor (#if, @_cdecl, @decorator)
            if ((c == '@' || (c == '#' && lang.LineComment != "#")) && i + 1 < n && (char.IsLetter(line[i + 1]) || line[i + 1] == '_'))
            {
                int st = i;
                i++;
                while (i < n && (char.IsLetterOrDigit(line[i]) || line[i] == '_')) i++;
                Emit(st, i, SyntaxTokenKind.Attribute);
                continue;
            }

            // PowerShell $variable
            if (c == '$' && lang.Id is "powershell" or "shell" && i + 1 < n && (char.IsLetter(line[i + 1]) || line[i + 1] == '_'))
            {
                int st = i;
                i++;
                while (i < n && (char.IsLetterOrDigit(line[i]) || line[i] == '_' || line[i] == ':')) i++;
                Emit(st, i, SyntaxTokenKind.Attribute);
                continue;
            }

            // Numbers (decimal, hex 0x.., binary 0b..)
            if (char.IsDigit(c))
            {
                int st = i;
                if (c == '0' && i + 1 < n && (line[i + 1] is 'x' or 'X' or 'b' or 'B' or 'o' or 'O'))
                {
                    i += 2;
                    while (i < n && (Uri.IsHexDigit(line[i]) || line[i] == '_')) i++;
                }
                else
                {
                    while (i < n && (char.IsDigit(line[i]) || line[i] is '.' or '_' or 'e' or 'E' or 'f' or 'F' or 'u' or 'U' or 'l' or 'L')) i++;
                }
                Emit(st, i, SyntaxTokenKind.Number);
                continue;
            }

            // Identifiers, Keywords, Types, Function Calls
            if (char.IsLetter(c) || c == '_')
            {
                int st = i;
                while (i < n && (char.IsLetterOrDigit(line[i]) || line[i] == '_')) i++;
                string word = line.Substring(st, i - st);
                string lookup = lang.CaseInsensitiveKeywords ? word.ToLowerInvariant() : word;

                if (lang.Keywords.Contains(lookup))
                {
                    Emit(st, i, SyntaxTokenKind.Keyword);
                }
                else
                {
                    // Peek next non-space char for function call `foo(`
                    int pk = i;
                    while (pk < n && line[pk] == ' ') pk++;
                    bool isCall = pk < n && line[pk] == '(';

                    if (lang.Id == "json" && pk < n && line[pk] == ':')
                        Emit(st, i, SyntaxTokenKind.TypeName);
                    else if (char.IsUpper(word[0]) && word.Length > 1 && word.Any(char.IsLower))
                        Emit(st, i, SyntaxTokenKind.TypeName);
                    else if (isCall)
                        Emit(st, i, SyntaxTokenKind.Function);
                    else
                        Emit(st, i, SyntaxTokenKind.Plain);
                }
                continue;
            }

            Emit(i, i + 1, SyntaxTokenKind.Plain);
            i++;
        }

        // JSON property keys ("key":) recolor to TypeName for crisp readability
        if (lang.Id == "json")
        {
            for (int k = 0; k < tokens.Count - 1; k++)
            {
                if (tokens[k].Item2 == SyntaxTokenKind.String && tokens[k + 1].Item1.TrimStart().StartsWith(':'))
                    tokens[k] = (tokens[k].Item1, SyntaxTokenKind.TypeName);
            }
        }

        return tokens;
    }

    private static List<(string, SyntaxTokenKind)> TokenizeMarkupLine(string line, ref bool inComment)
    {
        var tokens = new List<(string, SyntaxTokenKind)>();
        int n = line.Length;
        int i = 0;
        while (i < n)
        {
            if (inComment)
            {
                int close = line.IndexOf("-->", i, StringComparison.Ordinal);
                if (close < 0) { tokens.Add((line.Substring(i), SyntaxTokenKind.Comment)); return tokens; }
                tokens.Add((line.Substring(i, close + 3 - i), SyntaxTokenKind.Comment));
                inComment = false;
                i = close + 3;
                continue;
            }
            if (line.AsSpan(i).StartsWith("<!--", StringComparison.Ordinal))
            {
                int close = line.IndexOf("-->", i + 4, StringComparison.Ordinal);
                if (close < 0) { tokens.Add((line.Substring(i), SyntaxTokenKind.Comment)); inComment = true; return tokens; }
                tokens.Add((line.Substring(i, close + 3 - i), SyntaxTokenKind.Comment));
                i = close + 3;
                continue;
            }
            if (line[i] == '<')
            {
                int tagEnd = line.IndexOf('>', i);
                if (tagEnd < 0) tagEnd = n - 1;
                // Tokenize inside <Tag attr="val">
                int p = i;
                tokens.Add(("<", SyntaxTokenKind.Plain));
                p++;
                if (p <= tagEnd && (line[p] == '/' || line[p] == '?' || line[p] == '!'))
                {
                    tokens.Add((line[p].ToString(), SyntaxTokenKind.Plain));
                    p++;
                }
                int nameSt = p;
                while (p <= tagEnd && !char.IsWhiteSpace(line[p]) && line[p] != '>' && line[p] != '/') p++;
                if (p > nameSt) tokens.Add((line.Substring(nameSt, p - nameSt), SyntaxTokenKind.Keyword));

                while (p <= tagEnd)
                {
                    if (line[p] is '"' or '\'')
                    {
                        char q = line[p];
                        int st = p++;
                        while (p <= tagEnd && line[p] != q) p++;
                        if (p <= tagEnd) p++;
                        tokens.Add((line.Substring(st, p - st), SyntaxTokenKind.String));
                    }
                    else if (char.IsLetter(line[p]) || line[p] == '_')
                    {
                        int st = p;
                        while (p <= tagEnd && (char.IsLetterOrDigit(line[p]) || line[p] is ':' or '-' or '_' or '.')) p++;
                        tokens.Add((line.Substring(st, p - st), SyntaxTokenKind.TypeName));
                    }
                    else
                    {
                        tokens.Add((line[p].ToString(), SyntaxTokenKind.Plain));
                        p++;
                    }
                }
                i = tagEnd + 1;
                continue;
            }
            int nextLt = line.IndexOf('<', i);
            if (nextLt < 0) nextLt = n;
            tokens.Add((line.Substring(i, nextLt - i), SyntaxTokenKind.Plain));
            i = nextLt;
        }
        return tokens;
    }

    private static List<(string, SyntaxTokenKind)> TokenizeKeyValueLine(string line, SyntaxLanguageSpec lang)
    {
        var trimmed = line.TrimStart();
        if (trimmed.StartsWith('#') || trimmed.StartsWith(';'))
            return [(line, SyntaxTokenKind.Comment)];
        if (trimmed.StartsWith('[') && trimmed.EndsWith(']'))
            return [(line, SyntaxTokenKind.Attribute)];
        int sep = line.IndexOfAny(lang.Id == "yaml" ? [':'] : ['=', ':']);
        if (sep > 0)
        {
            var key = line.Substring(0, sep);
            var rest = line.Substring(sep);
            return [(key, SyntaxTokenKind.TypeName), (rest, SyntaxTokenKind.String)];
        }
        return [(line, SyntaxTokenKind.Plain)];
    }

    private static List<(string, SyntaxTokenKind)> TokenizeMarkdownLine(string line)
    {
        var t = line.TrimStart();
        if (t.StartsWith('#')) return [(line, SyntaxTokenKind.Keyword)];
        if (t.StartsWith("```")) return [(line, SyntaxTokenKind.Attribute)];
        if (t.StartsWith('>')) return [(line, SyntaxTokenKind.Comment)];
        if (t.StartsWith("- ") || t.StartsWith("* ")) return [(line.Substring(0, line.IndexOf(t[0]) + 1), SyntaxTokenKind.Attribute), (line.Substring(line.IndexOf(t[0]) + 1), SyntaxTokenKind.Plain)];
        return [(line, SyntaxTokenKind.Plain)];
    }

    // MARK: Language Definitions

    private static SyntaxLanguageSpec PlainSpec => new(L.S("纯文本", "Plain Text"), "plain", [], null, null, null);
    private static readonly SyntaxLanguageSpec MarkdownSpec = new("Markdown", "markdown", [], null, null, null);
    private static readonly SyntaxLanguageSpec JsonSpec = new("JSON", "json", ["true", "false", "null"], "//", "/*", "*/");

    private static readonly SyntaxLanguageSpec SwiftSpec = new(
        "Swift", "swift",
        [
            "import", "public", "private", "fileprivate", "internal", "open", "final", "static", "class", "struct", "enum", "protocol",
            "extension", "actor", "func", "init", "deinit", "subscript", "typealias", "associatedtype", "let", "var", "if", "else",
            "guard", "switch", "case", "default", "where", "for", "in", "while", "repeat", "break", "continue", "fallthrough",
            "return", "throw", "throws", "rethrows", "try", "catch", "do", "defer", "async", "await", "as", "is", "nil",
            "true", "false", "self", "Self", "super", "inout", "mutating", "nonmutating", "override", "lazy", "weak", "unowned",
            "some", "any", "sending", "consuming", "borrowing", "nonisolated", "isolated"
        ],
        "//", "/*", "*/");

    private static readonly SyntaxLanguageSpec CSharpSpec = new(
        "C#", "csharp",
        [
            "using", "namespace", "public", "private", "protected", "internal", "static", "readonly", "const", "sealed", "abstract",
            "virtual", "override", "partial", "class", "struct", "record", "interface", "enum", "delegate", "event", "void", "var",
            "bool", "byte", "sbyte", "short", "ushort", "int", "uint", "long", "ulong", "nint", "nuint", "float", "double", "decimal",
            "char", "string", "object", "dynamic", "if", "else", "switch", "case", "default", "when", "for", "foreach", "in", "while",
            "do", "break", "continue", "return", "yield", "throw", "try", "catch", "finally", "new", "null", "true", "false",
            "this", "base", "as", "is", "not", "and", "or", "ref", "out", "params", "async", "await", "lock", "fixed", "unsafe",
            "sizeof", "typeof", "nameof", "stackalloc", "extern", "get", "set", "init", "required", "where", "select", "from"
        ],
        "//", "/*", "*/");

    private static SyntaxLanguageSpec CppSpec(string label) => new(
        label, "cpp",
        [
            "auto", "bool", "break", "case", "catch", "char", "class", "const", "constexpr", "continue", "default", "delete", "do",
            "double", "else", "enum", "explicit", "extern", "false", "float", "for", "friend", "goto", "if", "inline", "int", "long",
            "namespace", "new", "noexcept", "nullptr", "operator", "private", "protected", "public", "register", "return", "short",
            "signed", "sizeof", "static", "struct", "switch", "template", "this", "throw", "true", "try", "typedef", "typename",
            "union", "unsigned", "using", "virtual", "void", "volatile", "while", "size_t", "uint8_t", "uint16_t", "uint32_t", "uint64_t", "int32_t", "int64_t"
        ],
        "//", "/*", "*/");

    private static readonly SyntaxLanguageSpec PythonSpec = new(
        "Python", "python",
        [
            "def", "class", "import", "from", "as", "if", "elif", "else", "for", "in", "while", "break", "continue", "pass",
            "return", "yield", "try", "except", "finally", "raise", "with", "lambda", "and", "or", "not", "is", "None", "True",
            "False", "async", "await", "global", "nonlocal", "assert", "del", "match", "case", "self"
        ],
        "#", "\"\"\"", "\"\"\"");

    private static SyntaxLanguageSpec JsTsSpec(string label, string id) => new(
        label, id,
        [
            "import", "export", "from", "default", "const", "let", "var", "function", "class", "extends", "implements", "interface",
            "type", "enum", "namespace", "public", "private", "protected", "readonly", "static", "abstract", "if", "else", "switch",
            "case", "break", "continue", "for", "of", "in", "while", "do", "return", "throw", "try", "catch", "finally", "new",
            "this", "super", "typeof", "instanceof", "void", "delete", "async", "await", "yield", "true", "false", "null", "undefined", "as", "keyof"
        ],
        "//", "/*", "*/");

    private static readonly SyntaxLanguageSpec RustSpec = new(
        "Rust", "rust",
        [
            "fn", "let", "mut", "const", "static", "pub", "crate", "mod", "use", "struct", "enum", "trait", "impl", "type", "where",
            "if", "else", "match", "for", "in", "while", "loop", "break", "continue", "return", "as", "ref", "move", "async", "await",
            "unsafe", "extern", "dyn", "self", "Self", "super", "true", "false", "Some", "None", "Ok", "Err",
            "u8", "u16", "u32", "u64", "usize", "i8", "i16", "i32", "i64", "isize", "f32", "f64", "bool", "str"
        ],
        "//", "/*", "*/");

    private static readonly SyntaxLanguageSpec GoSpec = new(
        "Go", "go",
        [
            "package", "import", "func", "type", "struct", "interface", "map", "chan", "var", "const", "if", "else", "switch",
            "case", "default", "select", "for", "range", "break", "continue", "return", "go", "defer", "fallthrough", "goto",
            "true", "false", "nil", "string", "int", "int64", "uint32", "uint64", "byte", "bool", "error", "any"
        ],
        "//", "/*", "*/");

    private static SyntaxLanguageSpec JavaKotlinSpec(string label, string id) => new(
        label, id,
        [
            "package", "import", "public", "private", "protected", "internal", "static", "final", "abstract", "sealed", "open", "data",
            "class", "interface", "object", "enum", "fun", "void", "val", "var", "if", "else", "when", "switch", "case", "default",
            "for", "in", "while", "do", "break", "continue", "return", "throw", "throws", "try", "catch", "finally", "new",
            "this", "super", "extends", "implements", "override", "true", "false", "null", "boolean", "int", "long", "double", "float", "byte", "char"
        ],
        "//", "/*", "*/");

    private static readonly SyntaxLanguageSpec SqlSpec = new(
        "SQL", "sql",
        [
            "select", "from", "where", "insert", "into", "values", "update", "set", "delete", "create", "table", "view", "index",
            "drop", "alter", "add", "column", "primary", "key", "foreign", "references", "not", "null", "unique", "default",
            "join", "inner", "left", "right", "outer", "on", "as", "and", "or", "in", "is", "like", "between", "order", "by",
            "group", "having", "limit", "offset", "distinct", "union", "all", "case", "when", "then", "else", "end", "asc", "desc",
            "begin", "commit", "rollback", "pragma", "integer", "text", "real", "blob", "varchar", "boolean", "count", "sum", "avg", "min", "max"
        ],
        "--", "/*", "*/", CaseInsensitiveKeywords: true);

    private static readonly SyntaxLanguageSpec PowerShellSpec = new(
        "PowerShell", "powershell",
        [
            "param", "function", "filter", "if", "elseif", "else", "switch", "foreach", "for", "while", "do", "until", "break",
            "continue", "return", "throw", "try", "catch", "finally", "trap", "in", "begin", "process", "end", "exit", "class", "enum"
        ],
        "#", "<#", "#>", CaseInsensitiveKeywords: true);

    private static SyntaxLanguageSpec ShellSpec(string label, string id) => new(
        label, id,
        [
            "if", "then", "else", "elif", "fi", "for", "in", "do", "done", "while", "until", "case", "esac", "function", "return",
            "exit", "export", "local", "readonly", "echo", "set", "unset", "shift", "source", "true", "false",
            "FROM", "RUN", "CMD", "COPY", "ADD", "WORKDIR", "ENV", "EXPOSE", "ENTRYPOINT", "ARG"
        ],
        "#", null, null);

    private static readonly SyntaxLanguageSpec BatchSpec = new(
        "Batch", "batch",
        ["echo", "set", "if", "else", "exist", "not", "for", "in", "do", "goto", "call", "exit", "start", "rem", "setlocal", "endlocal", "off", "on"],
        "rem ", null, null, CaseInsensitiveKeywords: true);

    private static SyntaxLanguageSpec CssSpec(string label) => new(
        label, "css",
        ["import", "media", "keyframes", "from", "to", "important", "var", "calc", "rgb", "rgba", "hsl", "none", "auto", "flex", "grid", "block", "inline", "solid", "transparent"],
        "//", "/*", "*/");

    private static SyntaxLanguageSpec MarkupSpec(string label) => new(label, "markup", [], null, "<!--", "-->", IsMarkup: true);
    private static SyntaxLanguageSpec KeyValueSpec(string label, string id, string comment) => new(label, id, [], comment, null, null, IsKeyValue: true);
}
