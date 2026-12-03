namespace DepotDesk.Core;

/// <summary>仓库路径/工作区根不合法时抛出，对应 API 的 422。</summary>
public sealed class PathRuleException : Exception
{
    public PathRuleException(string message) : base(message) { }
}

/// <summary>docs/03：仓库路径去盘符、落点 = 工作区根 + 仓库路径、禁止越出工作区。</summary>
public static class PathRules
{
    private static readonly char[] Separators = { '\\', '/' };

    /// <summary>规范化工作区根，返回带尾部分隔符的绝对路径，例如 C:\ 或 D:\Work\。</summary>
    public static string NormalizeRoot(string? root)
    {
        if (string.IsNullOrWhiteSpace(root)) throw new PathRuleException("工作区根不能为空");
        var value = root.Trim();
        if (value.Length == 2 && char.IsLetter(value[0]) && value[1] == ':')
            value += "\\";
        if (!Path.IsPathRooted(value)) throw new PathRuleException("工作区根必须是绝对路径（例如 C:\\ 或 D:\\Work）");
        string full;
        try { full = Path.GetFullPath(value); }
        catch (Exception ex) { throw new PathRuleException("工作区根不合法：" + ex.Message); }
        if (!full.EndsWith(Path.DirectorySeparatorChar)) full += Path.DirectorySeparatorChar;
        return full;
    }

    /// <summary>
    /// 源路径 → 仓库路径。源路径在工作区根下时取相对路径，否则去掉盘符。
    /// D:\A\B\C\E.txt → A/B/C/E.txt；root=D:\A 时 D:\A\B\E.txt → B/E.txt。
    /// </summary>
    public static string RepoPathFromSource(string? source, string? root)
    {
        if (string.IsNullOrWhiteSpace(source)) throw new PathRuleException("源路径不能为空");
        var value = source.Trim().Replace('/', '\\');
        if (Path.IsPathRooted(root) && !string.IsNullOrWhiteSpace(root))
        {
            var rootTrimmed = NormalizeRoot(root).TrimEnd('\\');
            if (!string.IsNullOrEmpty(rootTrimmed) &&
                value.StartsWith(rootTrimmed + "\\", StringComparison.OrdinalIgnoreCase))
            {
                value = value[(rootTrimmed.Length + 1)..];
            }
        }
        if (value.Length >= 2 && char.IsLetter(value[0]) && value[1] == ':')
            value = value[2..];
        value = value.TrimStart(Separators);
        return JoinSegments(value);
    }

    /// <summary>校验并拼出落盘绝对路径，确保仍在工作区根下。</summary>
    public static string ResolveTarget(string root, string repoPath)
    {
        var rootFull = NormalizeRoot(root);
        var segments = SplitSegments(repoPath);
        var full = Path.GetFullPath(Path.Combine(new[] { rootFull }.Concat(segments).ToArray()));
        if (full.Length <= rootFull.Length || !full.StartsWith(rootFull, StringComparison.OrdinalIgnoreCase))
            throw new PathRuleException("目标路径越出工作区根");
        return full;
    }

    /// <summary>工作区根是否是磁盘根（如 C:\）——根目录通常不可写，也不适合作工作区。</summary>
    public static bool IsDriveRoot(string? root)
    {
        if (string.IsNullOrWhiteSpace(root)) return false;
        var value = root.Trim();
        if (value.Length == 2 && char.IsLetter(value[0]) && value[1] == ':') return true;
        try
        {
            var full = NormalizeRoot(value);
            return full.Length == 3 && char.IsLetter(full[0]) && full[1] == ':' && full[2] == '\\';
        }
        catch { return false; }
    }

    /// <summary>判断绝对路径是否位于工作区根下。</summary>
    public static bool IsUnderRoot(string root, string fullPath)
    {
        var rootFull = NormalizeRoot(root);
        string full;
        try { full = Path.GetFullPath(fullPath); }
        catch { return false; }
        return full.Length > rootFull.Length && full.StartsWith(rootFull, StringComparison.OrdinalIgnoreCase);
    }

    /// <summary>相对路径规范化：分隔符统一为 /，拒绝 . / .. / 冒号 / Windows 非法字符。</summary>
    public static string NormalizeRelative(string? relativePath)
    {
        if (string.IsNullOrWhiteSpace(relativePath)) throw new PathRuleException("仓库路径不能为空");
        return JoinSegments(relativePath.Trim().Replace('/', '\\'));
    }

    private static string JoinSegments(string value)
    {
        var segments = SplitSegments(value);
        return string.Join("/", segments);
    }

    private static string[] SplitSegments(string value)
    {
        var segments = value.Split(Separators, StringSplitOptions.RemoveEmptyEntries);
        if (segments.Length == 0) throw new PathRuleException("仓库路径不能为空");
        foreach (var segment in segments)
        {
            if (segment == "." || segment == "..") throw new PathRuleException("仓库路径不能包含 . 或 ..");
            if (segment.IndexOf(':') >= 0) throw new PathRuleException("仓库路径不能再带盘符或冒号");
            if (segment.IndexOfAny(Path.GetInvalidFileNameChars()) >= 0)
                throw new PathRuleException("仓库路径包含非法字符：" + segment);
        }
        return segments;
    }
}
