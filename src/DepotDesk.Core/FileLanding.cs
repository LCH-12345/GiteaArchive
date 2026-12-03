using System.Security.Cryptography;

namespace DepotDesk.Core;

public enum DownloadPolicy
{
    Ask,
    Overwrite,
    Rename,
    Skip
}

public sealed record LandingResult(
    bool Skipped,
    string TargetPath,
    string RepoPath,
    long Size,
    string Sha256,
    string? BackupPath);

/// <summary>
/// docs/03 §6：下载落盘。临时文件 + fsync + rename，覆盖前备份到 .depotdesk/backup/，
/// 写盘后设置只读属性。
/// </summary>
public static class FileLanding
{
    public static DownloadPolicy ParsePolicy(string? raw) => raw?.Trim().ToLowerInvariant() switch
    {
        "skip" => DownloadPolicy.Skip,
        "rename" => DownloadPolicy.Rename,
        "overwrite" => DownloadPolicy.Overwrite,
        _ => DownloadPolicy.Ask
    };

    public static LandingResult Land(string root, string repoPath, ReadOnlySpan<byte> content, DownloadPolicy policy)
    {
        var target = PathRules.ResolveTarget(root, repoPath);
        var directory = Path.GetDirectoryName(target);
        if (string.IsNullOrEmpty(directory)) throw new PathRuleException("目标目录不合法");
        Directory.CreateDirectory(directory);

        string? backup = null;
        if (File.Exists(target))
        {
            if (policy == DownloadPolicy.Skip)
            {
                return new LandingResult(true, target, repoPath, new FileInfo(target).Length, "", null);
            }
            if (policy == DownloadPolicy.Rename)
            {
                target = UniqueName(target);
            }
            else
            {
                backup = CreateBackup(root, repoPath, target);
                File.SetAttributes(target, FileAttributes.Normal);
            }
        }

        WriteAtomic(target, content);
        File.SetAttributes(target, FileAttributes.ReadOnly);
        var sha = Convert.ToHexString(SHA256.HashData(content)).ToLowerInvariant();
        return new LandingResult(false, target, repoPath, content.Length, sha, backup);
    }

    /// <summary>解除/恢复只读；返回是否成功。</summary>
    public static bool SetReadOnly(string target, bool readOnly)
    {
        if (!File.Exists(target)) return false;
        var attributes = File.GetAttributes(target);
        var updated = readOnly
            ? attributes | FileAttributes.ReadOnly
            : attributes & ~FileAttributes.ReadOnly;
        File.SetAttributes(target, updated);
        return true;
    }

    public static string HashOf(string path)
    {
        using var stream = File.OpenRead(path);
        return Convert.ToHexString(SHA256.HashData(stream)).ToLowerInvariant();
    }

    private static void WriteAtomic(string target, ReadOnlySpan<byte> content)
    {
        var temp = target + "." + Guid.NewGuid().ToString("n") + ".tmp";
        try
        {
            using (var stream = new FileStream(temp, FileMode.CreateNew, FileAccess.Write, FileShare.None))
            {
                stream.Write(content);
                stream.Flush(true);
            }
            File.Move(temp, target, true);
        }
        finally
        {
            if (File.Exists(temp))
            {
                try { File.Delete(temp); } catch { }
            }
        }
    }

    private static string CreateBackup(string root, string repoPath, string target)
    {
        var stamp = DateTime.Now.ToString("yyyyMMdd-HHmmss-fff");
        var backupDir = Path.Combine(root, ".depotdesk", "backup", stamp);
        var backup = Path.Combine(backupDir, repoPath.Replace('/', Path.DirectorySeparatorChar));
        var parent = Path.GetDirectoryName(backup);
        if (!string.IsNullOrEmpty(parent)) Directory.CreateDirectory(parent);
        File.Copy(target, backup, true);
        return backup;
    }

    private static string UniqueName(string target)
    {
        var directory = Path.GetDirectoryName(target) ?? "";
        var name = Path.GetFileNameWithoutExtension(target);
        var extension = Path.GetExtension(target);
        for (var i = 1; i < 1000; i++)
        {
            var candidate = Path.Combine(directory, name + " (" + i + ")" + extension);
            if (!File.Exists(candidate)) return candidate;
        }
        throw new IOException("无法为重名文件生成新名称");
    }
}
