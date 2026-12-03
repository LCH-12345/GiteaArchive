using System.Text.Json;

namespace DepotDesk.Core;

public sealed class TagDownloadFileResult
{
    public string RepoPath { get; set; } = "";
    public string TargetPath { get; set; } = "";
    public long Size { get; set; }
    public string Sha256 { get; set; } = "";
    /// <summary>远端 blob sha，写入 FileEntry.RemoteSha。</summary>
    public string Sha { get; set; } = "";
    public bool Skipped { get; set; }
    public string? SkipReason { get; set; }
}

public sealed class TagDownloadResult
{
    public string Tag { get; set; } = "";
    public string Sha { get; set; } = "";
    public int Total { get; set; }
    public int Landed { get; set; }
    public int Skipped { get; set; }
    public int Failed { get; set; }
    public long Bytes { get; set; }
    public List<TagDownloadFileResult> Files { get; set; } = new();
    public List<string> Errors { get; set; } = new();
}

/// <summary>
/// 按标签下载整棵内容树：不覆盖本地已修改的文件（内容一致才跳过，否则记跳过原因），
/// 落盘后统一设为只读，返回可写入 state.json 的条目。
/// </summary>
public static class TagDownloader
{
    public const int MaxFiles = 500;
    public const long MaxBytes = 100L * 1024 * 1024;

    public static async Task<TagDownloadResult> DownloadAsync(GiteaClient gitea, string repoSlug, string tag,
        string root, CancellationToken cancellationToken = default)
    {
        if (string.IsNullOrWhiteSpace(tag)) throw new GiteaException("标签名不能为空");
        var result = new TagDownloadResult { Tag = tag.Trim() };
        var sha = await gitea.ResolveTagShaAsync(repoSlug, result.Tag, cancellationToken);
        if (string.IsNullOrWhiteSpace(sha)) throw new GiteaException("标签不存在：" + result.Tag, 404);
        result.Sha = sha;

        var tree = await gitea.GetTreeAtAsync(repoSlug, sha, cancellationToken);
        result.Total = tree.Count;
        if (tree.Count > MaxFiles)
            throw new GiteaException("标签包含 " + tree.Count + " 个文件，超过单次下载上限 " + MaxFiles, 413);

        var totalBytes = 0L;
        foreach (var entry in tree)
        {
            cancellationToken.ThrowIfCancellationRequested();
            var item = new TagDownloadFileResult { RepoPath = entry.Path, Sha = entry.Sha };
            try
            {
                var target = PathRules.ResolveTarget(root, entry.Path);
                item.TargetPath = target;
                if (entry.Size > 0 && totalBytes + entry.Size > MaxBytes)
                    throw new GiteaException("标签内容超过单次下载总量上限 100 MB", 413);

                var content = await gitea.GetRawAsync(repoSlug, entry.Path, sha, cancellationToken);
                item.Size = content.LongLength;
                item.Sha256 = Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(content))
                    .ToLowerInvariant();

                if (File.Exists(target))
                {
                    item.Skipped = true;
                    var sameBytes = new FileInfo(target).Length == item.Size;
                    item.SkipReason = sameBytes && FileLanding.HashOf(target) == item.Sha256
                        ? "本地已是该版本"
                        : "本地文件已修改，未覆盖";
                    result.Skipped++;
                    result.Files.Add(item);
                    continue;
                }

                var landing = FileLanding.Land(root, entry.Path, content, DownloadPolicy.Overwrite);
                item.Skipped = landing.Skipped;
                item.TargetPath = landing.TargetPath;
                item.Size = landing.Size;
                item.Sha256 = landing.Sha256;
                if (landing.Skipped)
                {
                    result.Skipped++;
                }
                else
                {
                    result.Landed++;
                    totalBytes += landing.Size;
                }
                result.Files.Add(item);
            }
            catch (Exception ex) when (ex is GiteaException or PathRuleException or IOException or UnauthorizedAccessException)
            {
                result.Failed++;
                result.Errors.Add(entry.Path + "：" + ex.Message);
            }
        }

        result.Bytes = totalBytes;
        return result;
    }
}
