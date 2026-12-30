using System.Text.Json;

namespace ShorePrismApp.Services;

public sealed record RecentEntry(string Path, string Name, bool IsDirectory, DateTime LastOpenedUtc);

public static class RecentFilesService
{
    private static readonly string StorePath = System.IO.Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
        "ShorePrism",
        "recent.json"
    );

    public static List<RecentEntry> Load()
    {
        try
        {
            if (!File.Exists(StorePath)) return [];
            var json = File.ReadAllText(StorePath);
            var items = JsonSerializer.Deserialize<List<RecentEntry>>(json) ?? [];
            return items.Where(i => File.Exists(i.Path) || Directory.Exists(i.Path)).Take(12).ToList();
        }
        catch
        {
            return [];
        }
    }

    public static void Record(string path)
    {
        try
        {
            var items = Load();
            items.RemoveAll(i => string.Equals(i.Path, path, StringComparison.OrdinalIgnoreCase));
            bool isDir = Directory.Exists(path);
            var name = System.IO.Path.GetFileName(path.TrimEnd('\\', '/'));
            if (string.IsNullOrEmpty(name)) name = path;
            items.Insert(0, new RecentEntry(path, name, isDir, DateTime.UtcNow));
            if (items.Count > 12) items = items.Take(12).ToList();

            var dir = System.IO.Path.GetDirectoryName(StorePath);
            if (!string.IsNullOrEmpty(dir)) Directory.CreateDirectory(dir);
            File.WriteAllText(StorePath, JsonSerializer.Serialize(items));
        }
        catch { }
    }

    public static void Clear()
    {
        try
        {
            if (File.Exists(StorePath)) File.Delete(StorePath);
        }
        catch { }
    }
}
