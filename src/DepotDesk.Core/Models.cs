using System.Text.Json.Serialization;

namespace DepotDesk.Core;

/// <summary>工作区设置：落盘位置 = 工作区根 + 仓库路径。</summary>
public sealed class WorkspaceSettings
{
    [JsonPropertyName("root")]
    public string Root { get; set; } = "C:\\";

    [JsonPropertyName("repo")]
    public string Repo { get; set; } = "studio/ui-kit";

    [JsonPropertyName("branch")]
    public string Branch { get; set; } = "main";

    [JsonPropertyName("synced_cl")]
    public int SyncedCl { get; set; }

    /// <summary>上次登录的 Gitea 地址，仅用于登录页回填，不含密码。</summary>
    [JsonPropertyName("login_url")]
    public string LoginUrl { get; set; } = "";

    /// <summary>上次登录的账号，仅用于登录页回填，不含密码。</summary>
    [JsonPropertyName("login_user")]
    public string LoginUser { get; set; } = "";
}

/// <summary>本地状态文件（docs/03 的 state.json）。</summary>
public sealed class StateFile
{
    [JsonPropertyName("version")]
    public int Version { get; set; } = 1;

    [JsonPropertyName("workspace")]
    public WorkspaceSettings Workspace { get; set; } = new();

    [JsonPropertyName("files")]
    public Dictionary<string, FileEntry> Files { get; set; } = new(StringComparer.OrdinalIgnoreCase);

    /// <summary>每个仓库路径已通过本工具提交过多少次（决定网盘列表的版本号）。</summary>
    [JsonPropertyName("revisions")]
    public Dictionary<string, int> Revisions { get; set; } = new(StringComparer.OrdinalIgnoreCase);

    [JsonPropertyName("changelists")]
    public List<ChangelistRecord> Changelists { get; set; } = new();

    public static bool TryGetFile(Dictionary<string, FileEntry> files, string repoPath, out FileEntry entry)
    {
        if (files.TryGetValue(repoPath, out entry!)) return true;
        foreach (var pair in files)
        {
            if (string.Equals(pair.Key, repoPath, StringComparison.OrdinalIgnoreCase))
            {
                entry = pair.Value;
                return true;
            }
        }
        entry = null!;
        return false;
    }

    public static void SetFile(Dictionary<string, FileEntry> files, string repoPath, FileEntry entry)
    {
        var stale = files.Keys
            .Where(k => string.Equals(k, repoPath, StringComparison.OrdinalIgnoreCase))
            .ToList();
        foreach (var key in stale) files.Remove(key);
        files[repoPath] = entry;
    }
}

/// <summary>已落盘文件记录。</summary>
public sealed class FileEntry
{
    [JsonPropertyName("local_rev")]
    public int LocalRev { get; set; }

    [JsonPropertyName("max_rev")]
    public int MaxRev { get; set; }

    [JsonPropertyName("readonly")]
    public bool Readonly { get; set; } = true;

    [JsonPropertyName("landed_path")]
    public string LandedPath { get; set; } = "";

    [JsonPropertyName("sha256")]
    public string Sha256 { get; set; } = "";

    /// <summary>下载/提交成功时记录的远端 blob sha，用于判断“远端是否已有新提交”。</summary>
    [JsonPropertyName("remote_sha")]
    public string RemoteSha { get; set; } = "";

    [JsonPropertyName("source_path")]
    public string SourcePath { get; set; } = "";

    [JsonPropertyName("size")]
    public long Size { get; set; }

    [JsonPropertyName("placeholder")]
    public bool Placeholder { get; set; }

    [JsonPropertyName("landed_at")]
    public string LandedAt { get; set; } = "";
}

/// <summary>返回给前端的本地文件视图。</summary>
public sealed class LocalFileInfo
{
    public string Path { get; set; } = "";
    public bool Exists { get; set; }
    public bool ReadOnly { get; set; }
    public int LocalRev { get; set; }
    public int MaxRev { get; set; }
    public bool Changed { get; set; }
    /// <summary>统一状态机（docs/09 §3）：notSynced / synced / outOfDate / modified。</summary>
    public string State { get; set; } = "";
    /// <summary>远端 blob sha 与记录不同（仅用于提示）。</summary>
    public bool RemoteChanged { get; set; }
    public long Size { get; set; }
    public string? LandedPath { get; set; }
    public bool Placeholder { get; set; }
}

/// <summary>变更列表（上传后先落这里，提交/搁置再动远端）。</summary>
public sealed class ChangelistRecord
{
    [JsonPropertyName("number")]
    public int Number { get; set; }

    [JsonPropertyName("description")]
    public string Description { get; set; } = "";

    [JsonPropertyName("status")]
    public string Status { get; set; } = "pending";

    [JsonPropertyName("author")]
    public string Author { get; set; } = "";

    [JsonPropertyName("base_cl")]
    public int BaseCl { get; set; }

    [JsonPropertyName("created_at")]
    public string CreatedAt { get; set; } = "";

    [JsonPropertyName("updated_at")]
    public string UpdatedAt { get; set; } = "";

    [JsonPropertyName("shelved_at")]
    public string? ShelvedAt { get; set; }

    [JsonPropertyName("sha")]
    public string? Sha { get; set; }

    [JsonPropertyName("files")]
    public List<ChangelistFile> Files { get; set; } = new();
}

public sealed class ChangelistFile
{
    [JsonPropertyName("path")]
    public string Path { get; set; } = "";

    [JsonPropertyName("source_path")]
    public string SourcePath { get; set; } = "";

    [JsonPropertyName("action")]
    public string Action { get; set; } = "add";

    [JsonPropertyName("size")]
    public long Size { get; set; }

    [JsonPropertyName("sha256")]
    public string Sha256 { get; set; } = "";

    /// <summary>暂存内容相对 stateDir/staging 的路径。</summary>
    [JsonPropertyName("staged_path")]
    public string StagedPath { get; set; } = "";
}

/// <summary>上传时提交的文件内容。</summary>
public sealed class ChangelistUploadFile
{
    public string Path { get; set; } = "";
    public string SourcePath { get; set; } = "";
    public string Action { get; set; } = "add";
    public byte[] Content { get; set; } = Array.Empty<byte>();
}
