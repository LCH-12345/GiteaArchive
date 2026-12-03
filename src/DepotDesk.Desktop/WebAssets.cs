using System.Security.Cryptography;
using System.Text;

namespace DepotDesk.Desktop;

/// <summary>把嵌入 exe 的前端资源释放到 %LOCALAPPDATA%\DepotDesk\web\&lt;hash&gt;，返回目录。</summary>
public static class WebAssets
{
    private const string Prefix = "DepotDesk.Web.";

    public static string EnsureExtracted()
    {
        var assembly = typeof(WebAssets).Assembly;
        var names = assembly.GetManifestResourceNames()
            .Where(name => name.StartsWith(Prefix, StringComparison.Ordinal))
            .OrderBy(name => name, StringComparer.Ordinal)
            .ToArray();
        if (names.Length == 0) throw new InvalidOperationException("前端资源未嵌入程序集");

        var signature = string.Join(",", names) + ":" + assembly.ManifestModule.ModuleVersionId;
        var hash = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(signature)))
            .ToLowerInvariant()[..12];
        var target = Path.Combine(LocalDir(), "web", hash);
        if (File.Exists(Path.Combine(target, "index.html"))) return target;

        var temp = target + ".tmp-" + Guid.NewGuid().ToString("n");
        Directory.CreateDirectory(temp);
        foreach (var name in names)
        {
            var fileName = name[Prefix.Length..];
            var path = Path.Combine(temp, fileName);
            using var source = assembly.GetManifestResourceStream(name)
                               ?? throw new InvalidOperationException("读取资源失败：" + name);
            using var destination = File.Create(path);
            source.CopyTo(destination);
        }

        if (Directory.Exists(target)) Directory.Delete(target, true);
        Directory.Move(temp, target);
        return target;
    }

    public static string LocalDir()
    {
        var dir = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "DepotDesk");
        Directory.CreateDirectory(dir);
        return dir;
    }

    public static string UserDataFolder()
    {
        var dir = Path.Combine(LocalDir(), "WebView2");
        Directory.CreateDirectory(dir);
        return dir;
    }
}
