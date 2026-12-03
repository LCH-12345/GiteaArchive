namespace DepotDesk.Core;

/// <summary>读取落盘文件的当前状态（是否存在、是否只读、是否被改动）。</summary>
public static class LocalScanner
{
    public static LocalFileInfo Inspect(string repoPath, FileEntry? entry)
    {
        var info = new LocalFileInfo
        {
            Path = repoPath,
            LandedPath = entry?.LandedPath,
            LocalRev = entry?.LocalRev ?? 0,
            Placeholder = entry?.Placeholder ?? false
        };
        if (string.IsNullOrWhiteSpace(info.LandedPath)) return info;

        var file = new FileInfo(info.LandedPath);
        if (!file.Exists) return info;

        info.Exists = true;
        info.ReadOnly = file.Attributes.HasFlag(FileAttributes.ReadOnly);
        info.Size = file.Length;
        if (!string.IsNullOrEmpty(entry!.Sha256))
        {
            try
            {
                info.Changed = !string.Equals(FileLanding.HashOf(info.LandedPath), entry.Sha256,
                    StringComparison.OrdinalIgnoreCase);
            }
            catch (IOException)
            {
                info.Changed = true;
            }
            catch (UnauthorizedAccessException)
            {
                // 只读文件也能读；这里多数是权限问题，按“无法确认”处理为已修改。
                info.Changed = true;
            }
        }
        return info;
    }
}
