namespace DepotDesk.Server;

public sealed class AppServerOptions
{
    public string WebRoot { get; set; } = "";
    public string StateDir { get; set; } = "";
    public int Port { get; set; }
    public string Mode { get; set; } = "desktop";
    public string? DriverVersion { get; set; }
    public string? RootOverride { get; set; }
}

public sealed class SettingsRequest
{
    public string? Root { get; set; }
    public string? Repo { get; set; }
    public string? Branch { get; set; }
}

public sealed class DownloadRequest
{
    public string? Path { get; set; }
    public int Rev { get; set; }
    public string? Policy { get; set; }
    public string? LocalPath { get; set; }

    /// <summary>指定版本/标签；空则用工作区分支。</summary>
    public string? Ref { get; set; }
}

public sealed class DownloadTagRequest
{
    public string? Name { get; set; }
}

public sealed class DeleteRemoteRequest
{
    public string? Path { get; set; }
    public string? Message { get; set; }
}


public sealed class ReadonlyRequest
{
    public string? Path { get; set; }
    public bool ReadOnly { get; set; }
}

public sealed class OpenRequest
{
    public string? Path { get; set; }
}

public sealed class GiteaTestRequest
{
    public string? Url { get; set; }
    public string? User { get; set; }
    public string? Secret { get; set; }
    public string? AuthType { get; set; }
}

/// <summary>登录页回填用的地址与账号（不包含密码 / 令牌）。</summary>
public sealed class LoginHintRequest
{
    public string? Url { get; set; }
    public string? User { get; set; }
}

public sealed class CreateChangelistRequest
{
    public string? Description { get; set; }
    public List<StageFileRequest>? Files { get; set; }
}

public sealed class StageFileRequest
{
    public string? Path { get; set; }
    public string? SourcePath { get; set; }
    public string? Action { get; set; }

    /// <summary>文件内容的 base64（浏览器用 FileReader 读出）。</summary>
    public string? Data { get; set; }
}

public sealed class UpdateChangelistRequest
{
    public string? Description { get; set; }
}

public sealed class RemoveChangelistFileRequest
{
    public string? Path { get; set; }
}

public sealed class ClientLogRequest
{
    public string? Level { get; set; }
    public string? Source { get; set; }
    public string? Message { get; set; }
    public string? Detail { get; set; }
}

public sealed class StatFilesRequest
{
    public string[]? Paths { get; set; }
}

/// <summary>获取最新版：只认仓库路径，落点由工作区根决定。</summary>
public sealed class LatestFileRequest
{
    public string? Path { get; set; }
}