using System.Net;
using System.Net.Http.Headers;
using System.Net.Security;
using System.Text;
using System.Text.Json;

namespace DepotDesk.Core;

public sealed class GiteaTestResult
{
    public bool Ok { get; set; }
    public string? Url { get; set; }
    public string? Version { get; set; }
    public string? Login { get; set; }
    public string? DisplayName { get; set; }
    public int? Status { get; set; }
    public string? Error { get; set; }
}

public sealed class GiteaSession
{
    public string BaseUrl { get; set; } = "";
    public string AuthHeader { get; set; } = "";
    public string User { get; set; } = "";
    public string Repo { get; set; } = "";
    public string Branch { get; set; } = "main";
}

public sealed class GiteaException : Exception
{
    public GiteaException(string message, int status = 0) : base(message) => Status = status;

    public int Status { get; }
}

public sealed class GiteaTreeEntry
{
    public string Path { get; set; } = "";
    public long Size { get; set; }
    public string Sha { get; set; } = "";
    public string Type { get; set; } = "blob";

    /// <summary>由本地记录的提交次数回填；1 表示只见过一次。</summary>
    public int Rev { get; set; } = 1;

    /// <summary>统一状态机结果（docs/09 §3），由服务端回填。</summary>
    public string State { get; set; } = "";

    /// <summary>本地已下载到的版本号；0 = 尚未下载。</summary>
    public int LocalRev { get; set; }

    /// <summary>当前分支上该路径的提交次数（本地计数）。</summary>
    public int MaxRev { get; set; } = 1;
}

public sealed class GiteaCommitFileInfo
{
    public string Path { get; set; } = "";
    public string Action { get; set; } = "modify";
    public int Rev { get; set; } = 1;
    public long Size { get; set; }
}

public sealed class GiteaCommitInfo
{
    public string Sha { get; set; } = "";
    public string ShortSha { get; set; } = "";
    public string Message { get; set; } = "";
    public string Description { get; set; } = "";
    public string Author { get; set; } = "";
    public string Time { get; set; } = "";
    public string HtmlUrl { get; set; } = "";
    public List<GiteaCommitFileInfo> Files { get; set; } = new();
    public int Cl { get; set; }
}

public sealed class GiteaTagInfo
{
    public string Name { get; set; } = "";
    public string Sha { get; set; } = "";
    public string Time { get; set; } = "";
    public int Cl { get; set; }
}

/// <summary>当前账号可见的仓库（GET /user/repos），供登录后选择真实仓库。</summary>
public sealed class GiteaRepoInfo
{
    public string FullName { get; set; } = "";
    public string Name { get; set; } = "";
    public string Owner { get; set; } = "";
    public string DefaultBranch { get; set; } = "";
    public bool Private { get; set; }
    public string Description { get; set; } = "";
    public string Updated { get; set; } = "";
}

public sealed class GiteaCommitResult
{
    public string Sha { get; set; } = "";
    public string HtmlUrl { get; set; } = "";
    /// <summary>本次提交实际分批上传 blob 的批次数。</summary>
    public int Batches { get; set; } = 1;
    public int FileCount { get; set; }
    /// <summary>提交后每个仓库路径对应的 blob sha（写入 FileEntry.RemoteSha）。</summary>
    public Dictionary<string, string> Shas { get; set; } = new(StringComparer.OrdinalIgnoreCase);
}

/// <summary>实例限额。Gitea 只暴露单文件上限，单批文件数沿用保守默认值。</summary>
public sealed class GiteaLimits
{
    public int FilesPerBatch { get; set; } = 100;
    public int FileSizeMb { get; set; } = 50;
    /// <summary>gitea = 从实例读到；default = 实例未暴露时使用默认值。</summary>
    public string Source { get; set; } = "default";
}

public sealed class GiteaDiffResult
{
    public string Sha { get; set; } = "";
    public string Text { get; set; } = "";
    public bool Truncated { get; set; }
}

/// <summary>Gitea REST 读取（登录/测试连接/raw 文件）；提交类接口留给后续版本。</summary>
public sealed class GiteaClient : IDisposable
{
    private static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web);

    /*
     * 发送大请求时必须使用宽松转义：base64 里的 '+' 默认会被写成 \u002B，
     * 几十 MB 的请求会膨胀约 10%，Gitea 解析这种大量转义的 JSON 会卡到超时（实测 >300 秒）。
     * 宽松模式直接输出 UTF-8 原文，仍是合法 JSON。
     */
    private static readonly JsonSerializerOptions RequestJsonOptions = new(JsonSerializerDefaults.Web)
    {
        Encoder = System.Text.Encodings.Web.JavaScriptEncoder.UnsafeRelaxedJsonEscaping
    };
    private readonly HttpClient _http;

    public GiteaClient()
    {
        var handler = new HttpClientHandler
        {
            // Gitea 一般在内网直连；关掉系统代理探测，避免内网地址被 WPAD 拖慢数秒。
            // 证书一律走系统信任链校验，不提供跳过开关。
            UseProxy = false
        };
        _http = new HttpClient(handler) { Timeout = TimeSpan.FromSeconds(300) };
    }

    public GiteaSession? Session { get; private set; }

    /// <summary>最近一次连接测试读到的 Gitea 版本，供设置页显示。</summary>
    public string? Version { get; private set; }

    /// <summary>最近一次读取到的实例限额；未读取过时为保守默认值。</summary>
    public GiteaLimits Limits { get; private set; } = new();

    public static string NormalizeUrl(string? raw)
    {
        var value = (raw ?? "").Trim();
        if (value.Length == 0) return "";
        if (!value.StartsWith("http://", StringComparison.OrdinalIgnoreCase) &&
            !value.StartsWith("https://", StringComparison.OrdinalIgnoreCase))
        {
            value = "https://" + value;
        }
        return value.TrimEnd('/');
    }

    /// <summary>
    /// 连接测试。地址没写协议时，先用未认证的 /version 探测 http 与 https 哪个能通，
    /// 再拿凭证去校验 /user。HTTPS 证书走系统信任链校验，不接受自签名证书。
    /// </summary>
    public async Task<GiteaTestResult> TestAsync(string? rawUrl, string? user, string? secret, string? authType,
        CancellationToken cancellationToken = default)
    {
        var candidateInfo = BuildBaseCandidatesWithInfo(rawUrl);
        if (candidateInfo.Candidates.Length == 0)
            return new GiteaTestResult { Ok = false, Error = "请输入 Gitea 地址，例如 git.example.com 或 http://192.168.1.10:3000" };

        GiteaTestResult? last = null;
        // 没写协议时并发探测 http/https（各自 2s 级别的失败重试很常见），选第一个能通的。
        var probes = candidateInfo.Candidates.Length > 1
            ? await Task.WhenAll(candidateInfo.Candidates.Select(c => ProbeAsync(c, cancellationToken)))
            : new[] { await ProbeAsync(candidateInfo.Candidates[0], cancellationToken) };

        for (var i = 0; i < probes.Length; i++)
        {
            if (!probes[i].Ok)
            {
                last = probes[i];
                continue;
            }

            var result = await TestCoreAsync(candidateInfo.Candidates[i], probes[i].Version, user, secret, authType,
                cancellationToken);
            if (result.Ok) return result;

            // 协议已经能通：失败只可能是账号/权限，换协议没有意义。
            last = result;
            break;
        }

        return DecorateFailure(last!, candidateInfo);
    }

    private static bool IsSslFailure(GiteaTestResult result)
    {
        var text = result.Error ?? "";
        return text.Contains("SSL", StringComparison.OrdinalIgnoreCase) ||
               text.Contains("certificate", StringComparison.OrdinalIgnoreCase);
    }

    internal sealed record CandidateInfo(string[] Candidates, bool ExplicitScheme, string Raw);
    private static GiteaTestResult DecorateFailure(GiteaTestResult result, CandidateInfo info)
    {
        string hint;
        if (result.Status == 401 || result.Status == 403)
        {
            hint = "账号、密码或访问令牌不正确";
        }
        else if (IsSslFailure(result))
        {
            hint = info.ExplicitScheme
                ? "HTTPS 证书校验未通过：请让管理员改用受信任的证书，或把地址改为 http://（明文端口）"
                : "已自动尝试 http:// 与 https://；HTTPS 证书必须受系统信任，否则请改用 http:// 地址";
        }
        else if (info.Candidates.Length > 1)
        {
            hint = "已自动尝试 http:// 与 https://；请检查地址、端口与网络是否可达";
        }
        else
        {
            hint = "请检查地址、端口与网络是否可达";
        }

        var message = (result.Error ?? "连接失败").TrimEnd('。', '.');
        result.Error = message + "。" + hint + "。";
        return result;
    }

    /// <summary>把用户输入展开成候选根地址：写了协议只试它；没写就 http 先、https 后（靠探测决定）。</summary>
    internal static string[] BuildBaseCandidates(string? rawUrl)
        => BuildBaseCandidatesWithInfo(rawUrl).Candidates;

    internal static CandidateInfo BuildBaseCandidatesWithInfo(string? rawUrl)
    {
        var raw = (rawUrl ?? "").Trim();
        if (raw.Length == 0) return new CandidateInfo(Array.Empty<string>(), false, raw);
        if (raw.StartsWith("http://", StringComparison.OrdinalIgnoreCase) ||
            raw.StartsWith("https://", StringComparison.OrdinalIgnoreCase))
        {
            return new CandidateInfo(new[] { NormalizeUrl(raw) }, true, raw);
        }

        // 内网实例多为明文 HTTP：先试 http，再试 https。
        return new CandidateInfo(new[]
        {
            NormalizeUrl("http://" + raw),
            NormalizeUrl("https://" + raw)
        }, false, raw);
    }

    /// <summary>不带凭证地探测 /api/v1/version，用来决定该用 http 还是 https。</summary>
    private async Task<GiteaTestResult> ProbeAsync(string baseUrl, CancellationToken cancellationToken)
    {
        try
        {
            using var request = new HttpRequestMessage(HttpMethod.Get, baseUrl + "/api/v1/version");
            using var response = await _http.SendAsync(request, cancellationToken);
            var body = await response.Content.ReadAsStringAsync(cancellationToken);
            if (!response.IsSuccessStatusCode)
            {
                return new GiteaTestResult
                {
                    Ok = false,
                    Url = baseUrl,
                    Status = (int)response.StatusCode,
                    Error = Truncate(body, 300) ?? response.ReasonPhrase
                };
            }

            string? version = null;
            try
            {
                using var doc = JsonDocument.Parse(body);
                if (doc.RootElement.TryGetProperty("version", out var v)) version = v.GetString();
            }
            catch (JsonException) { }

            return new GiteaTestResult { Ok = true, Url = baseUrl, Version = version };
        }
        catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException or UriFormatException)
        {
            return new GiteaTestResult { Ok = false, Url = baseUrl, Error = ex.Message };
        }
    }

    private async Task<GiteaTestResult> TestCoreAsync(string baseUrl, string? knownVersion, string? user, string? secret,
        string? authType, CancellationToken cancellationToken)
    {
        if (!Uri.TryCreate(baseUrl, UriKind.Absolute, out var uri) ||
            (uri.Scheme != Uri.UriSchemeHttp && uri.Scheme != Uri.UriSchemeHttps))
        {
            return new GiteaTestResult { Ok = false, Error = "地址不合法，需要 http(s):// 前缀" };
        }

        var authTypeValue = string.IsNullOrWhiteSpace(authType) ? "token" : authType.Trim().ToLowerInvariant();
        string? authorization = null;
        if (!string.IsNullOrEmpty(secret))
        {
            authorization = authTypeValue == "token"
                ? "token " + secret.Trim()
                : "Basic " + Convert.ToBase64String(Encoding.UTF8.GetBytes((user ?? "").Trim() + ":" + secret));
        }

        try
        {
            string? version = knownVersion;
            string? login = null;
            string? display = null;
            using var userRequest = new HttpRequestMessage(HttpMethod.Get, baseUrl + "/api/v1/user");
            if (authorization != null)
                userRequest.Headers.TryAddWithoutValidation("Authorization", authorization);
            using var userResponse = await _http.SendAsync(userRequest, cancellationToken);
            var userBody = await userResponse.Content.ReadAsStringAsync(cancellationToken);
            if (!userResponse.IsSuccessStatusCode)
            {
                return new GiteaTestResult
                {
                    Ok = false,
                    Url = baseUrl,
                    Version = version,
                    Status = (int)userResponse.StatusCode,
                    Error = Truncate(userBody, 300) ?? userResponse.ReasonPhrase
                };
            }

            using (var doc = JsonDocument.Parse(userBody))
            {
                if (doc.RootElement.TryGetProperty("login", out var l)) login = l.GetString();
                if (doc.RootElement.TryGetProperty("full_name", out var f) && f.ValueKind == JsonValueKind.String)
                    display = f.GetString();
            }

            if (string.IsNullOrWhiteSpace(version))
            {
                // /user 通了但探测没拿到版本：补一次 /version，失败不影响登录。
                try
                {
                    using var versionRequest = new HttpRequestMessage(HttpMethod.Get, baseUrl + "/api/v1/version");
                    using var versionResponse = await _http.SendAsync(versionRequest, cancellationToken);
                    if (versionResponse.IsSuccessStatusCode)
                    {
                        var versionBody = await versionResponse.Content.ReadAsStringAsync(cancellationToken);
                        using var doc = JsonDocument.Parse(versionBody);
                        if (doc.RootElement.TryGetProperty("version", out var v)) version = v.GetString();
                    }
                }
                catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException or JsonException) { }
            }

            Session = new GiteaSession
            {
                BaseUrl = baseUrl,
                AuthHeader = authorization ?? "",
                User = login ?? (user ?? "").Trim()
            };
            Version = version;

            return new GiteaTestResult
            {
                Ok = true,
                Url = baseUrl,
                Version = version,
                Login = login ?? (user ?? "").Trim(),
                DisplayName = string.IsNullOrWhiteSpace(display) ? login : display
            };
        }
        catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException or UriFormatException or JsonException)
        {
            return new GiteaTestResult { Ok = false, Url = baseUrl, Error = ex.Message };
        }
    }

    /// <summary>读取仓库某个版本的原始文件；未连接 Gitea 时抛 GiteaException。</summary>
    public async Task<byte[]> GetRawAsync(string repoSlug, string repoPath, string branch,
        CancellationToken cancellationToken = default)
    {
        var session = Session ?? throw new GiteaException("尚未连接 Gitea");
        if (string.IsNullOrWhiteSpace(repoSlug) || !repoSlug.Contains('/'))
            throw new GiteaException("仓库标识不合法：" + repoSlug);
        var escaped = string.Join("/", repoPath.Split('/').Select(Uri.EscapeDataString));
        var url = session.BaseUrl + "/api/v1/repos/" + repoSlug + "/raw/" + escaped +
                  "?ref=" + Uri.EscapeDataString(string.IsNullOrWhiteSpace(branch) ? "main" : branch);
        using var request = new HttpRequestMessage(HttpMethod.Get, url);
        if (!string.IsNullOrEmpty(session.AuthHeader))
            request.Headers.TryAddWithoutValidation("Authorization", session.AuthHeader);
        using var response = await _http.SendAsync(request, cancellationToken);
        if (!response.IsSuccessStatusCode)
            throw new GiteaException("读取远端文件失败（HTTP " + (int)response.StatusCode + "）");
        await using var stream = await response.Content.ReadAsStreamAsync(cancellationToken);
        using var buffer = new MemoryStream();
        await stream.CopyToAsync(buffer, cancellationToken);
        if (buffer.Length > 16 * 1024 * 1024) throw new GiteaException("远端文件超过 16 MB，测试版暂不下发");
        return buffer.ToArray();
    }

    /// <summary>仓库内容树（工作区「网盘」列表的数据源）。</summary>
    public async Task<IReadOnlyList<GiteaTreeEntry>> GetTreeAsync(string repoSlug, string branch,
        CancellationToken cancellationToken = default)
    {
        var session = RequireSession();
        var url = RepoApi(session, repoSlug) + "/git/trees/" + Uri.EscapeDataString(Blank(branch, "main")) +
                  "?recursive=true&per_page=1000";
        using var doc = await GetJsonAsync(url, cancellationToken);
        var result = new List<GiteaTreeEntry>();
        if (doc.RootElement.TryGetProperty("tree", out var tree) && tree.ValueKind == JsonValueKind.Array)
        {
            foreach (var item in tree.EnumerateArray())
            {
                var type = ReadString(item, "type");
                if (!string.Equals(type, "blob", StringComparison.OrdinalIgnoreCase)) continue;
                result.Add(new GiteaTreeEntry
                {
                    Path = ReadString(item, "path"),
                    Size = ReadLong(item, "size"),
                    Sha = ReadString(item, "sha"),
                    Type = type
                });
            }
        }
        return result.OrderBy(x => x.Path, StringComparer.OrdinalIgnoreCase).ToList();
    }

    /// <summary>提交历史（含每个 commit 的文件清单）。</summary>
    public async Task<IReadOnlyList<GiteaCommitInfo>> GetCommitsAsync(string repoSlug, string branch, int limit = 50,
        CancellationToken cancellationToken = default)
    {
        var session = RequireSession();
        var url = RepoApi(session, repoSlug) + "/commits?sha=" + Uri.EscapeDataString(Blank(branch, "main")) +
                  "&limit=" + Math.Clamp(limit, 1, 100) + "&page=1";
        using var doc = await GetJsonAsync(url, cancellationToken);
        return MapCommits(doc.RootElement);
    }

    /// <summary>单个文件的提交历史（按 path 过滤），最新一条 rev 最大。</summary>
    public async Task<IReadOnlyList<GiteaCommitInfo>> GetCommitsForPathAsync(string repoSlug, string branch,
        string repoPath, int limit = 30, CancellationToken cancellationToken = default)
    {
        var session = RequireSession();
        if (string.IsNullOrWhiteSpace(repoPath)) throw new GiteaException("文件路径不能为空");
        var escaped = string.Join("/", repoPath.Split('/').Select(Uri.EscapeDataString));
        var url = RepoApi(session, repoSlug) + "/commits?sha=" + Uri.EscapeDataString(Blank(branch, "main")) +
                  "&path=" + escaped + "&limit=" + Math.Clamp(limit, 1, 100) + "&page=1";
        using var doc = await GetJsonAsync(url, cancellationToken);
        return MapCommits(doc.RootElement);
    }

    /// <summary>统计每个文件在分支历史中的提交次数（就是它的版本号上限）。</summary>
    public async Task<Dictionary<string, int>> GetCommitPathCountsAsync(string repoSlug, string branch,
        int maxPages = 20, CancellationToken cancellationToken = default)
    {
        var session = RequireSession();
        var counts = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase);
        const int perPage = 100;
        for (var page = 1; page <= Math.Clamp(maxPages, 1, 100); page++)
        {
            var url = RepoApi(session, repoSlug) + "/commits?sha=" + Uri.EscapeDataString(Blank(branch, "main")) +
                      "&stat=false&limit=" + perPage + "&page=" + page;
            using var doc = await GetJsonAsync(url, cancellationToken);
            if (doc.RootElement.ValueKind != JsonValueKind.Array) break;
            var seen = 0;
            foreach (var item in doc.RootElement.EnumerateArray())
            {
                seen++;
                if (!item.TryGetProperty("files", out var files) || files.ValueKind != JsonValueKind.Array)
                    continue;
                foreach (var file in files.EnumerateArray())
                {
                    if (!file.TryGetProperty("filename", out var name)) continue;
                    var path = name.GetString();
                    if (string.IsNullOrWhiteSpace(path)) continue;
                    counts[path!] = counts.TryGetValue(path!, out var n) ? n + 1 : 1;
                }
            }
            /* 最后一页不足 100 条说明已经翻到底。 */
            if (seen < perPage) break;
        }
        return counts;
    }

    /// <summary>读取某次提交的 diff 文本（Gitea 的 .diff 端点），超过上限截断。</summary>
    public async Task<GiteaDiffResult> GetDiffAsync(string repoSlug, string sha, int maxChars = 400_000,
        CancellationToken cancellationToken = default)
    {
        var session = RequireSession();
        if (string.IsNullOrWhiteSpace(sha) || sha.Length < 7) throw new GiteaException("提交标识不合法");
        var url = RepoApi(session, repoSlug) + "/git/commits/" + Uri.EscapeDataString(sha) + ".diff";
        using var request = new HttpRequestMessage(HttpMethod.Get, url);
        if (!string.IsNullOrEmpty(session.AuthHeader))
            request.Headers.TryAddWithoutValidation("Authorization", session.AuthHeader);
        request.Headers.TryAddWithoutValidation("Accept", "text/plain");
        using var response = await _http.SendAsync(request, cancellationToken);
        var text = await response.Content.ReadAsStringAsync(cancellationToken);
        if (!response.IsSuccessStatusCode)
        {
            if (response.StatusCode == HttpStatusCode.NotFound)
                return new GiteaDiffResult { Sha = sha, Text = "" };
            throw new GiteaException(
                "读取差异失败（HTTP " + (int)response.StatusCode + "）：" + Truncate(text, 300),
                (int)response.StatusCode);
        }

        var truncated = text.Length > maxChars;
        return new GiteaDiffResult
        {
            Sha = sha,
            Text = truncated ? text[..maxChars] : text,
            Truncated = truncated
        };
    }

    /// <summary>读取指定提交/标签对应内容树（只有 blob），用于按标签下载。</summary>
    public async Task<IReadOnlyList<GiteaTreeEntry>> GetTreeAtAsync(string repoSlug, string commitish,
        CancellationToken cancellationToken = default)
    {
        var session = RequireSession();
        var baseUrl = RepoApi(session, repoSlug) + "/git/trees/" + Uri.EscapeDataString(commitish) +
                      "?recursive=true&per_page=1000&page=";
        var result = new List<GiteaTreeEntry>();
        for (var page = 1; page <= 20; page++)
        {
            using var doc = await GetJsonAsync(baseUrl + page, cancellationToken);
            var added = 0;
            if (doc.RootElement.TryGetProperty("tree", out var tree) && tree.ValueKind == JsonValueKind.Array)
            {
                foreach (var item in tree.EnumerateArray())
                {
                    added++;
                    if (!string.Equals(ReadString(item, "type"), "blob", StringComparison.OrdinalIgnoreCase)) continue;
                    result.Add(new GiteaTreeEntry
                    {
                        Path = ReadString(item, "path"),
                        Size = ReadLong(item, "size"),
                        Sha = ReadString(item, "sha"),
                        Type = "blob"
                    });
                }
            }
            if (added < 1000) break;
        }
        return result.OrderBy(x => x.Path, StringComparer.OrdinalIgnoreCase).ToList();
    }

    public async Task<string> ResolveTagShaAsync(string repoSlug, string tag, CancellationToken cancellationToken = default)
    {
        var session = RequireSession();
        var url = RepoApi(session, repoSlug) + "/tags/" + Uri.EscapeDataString(tag.Trim());
        using var doc = await GetJsonAsync(url, cancellationToken);
        if (doc.RootElement.TryGetProperty("commit", out var commit)) return ReadString(commit, "sha");
        return ReadString(doc.RootElement, "sha");
    }

    /// <summary>读取实例限额：Gitea 的 /settings/attachment 暴露单文件上限（单位 MB），单批文件数用默认值。</summary>
    public async Task<GiteaLimits> GetLimitsAsync(string repoSlug, CancellationToken cancellationToken = default)
    {
        var session = RequireSession();
        var limits = new GiteaLimits();
        try
        {
            using var doc = await GetJsonAsync(session.BaseUrl + "/api/v1/settings/attachment", cancellationToken);
            var maxSize = ReadLong(doc.RootElement, "max_size");
            if (maxSize > 0)
            {
                limits.FileSizeMb = (int)Math.Clamp(maxSize, 1, 4096);
                limits.Source = "gitea";
            }
        }
        catch (GiteaException)
        {
            // 旧版 Gitea 或权限不足时保留默认限额，不阻断使用。
        }
        Limits = limits;
        return limits;
    }

    /// <summary>删除远端单个文件：先读文件指纹，再走 Gitea 的 contents DELETE（一次提交）。</summary>
    public async Task<GiteaCommitResult> DeleteFileAsync(string repoSlug, string branch, string repoPath,
        string message, CancellationToken cancellationToken = default)
    {
        var session = RequireSession();
        var repoApi = RepoApi(session, repoSlug);
        var branchName = Blank(branch, "main");
        if (string.IsNullOrWhiteSpace(repoPath)) throw new GiteaException("文件路径不能为空");
        var escaped = string.Join("/", repoPath.Split('/').Select(Uri.EscapeDataString));

        using var current = await GetJsonAsync(repoApi + "/contents/" + escaped + "?ref=" +
                                               Uri.EscapeDataString(branchName), cancellationToken);
        var sha = ReadString(current.RootElement, "sha");
        var type = ReadString(current.RootElement, "type");
        if (!string.Equals(type, "file", StringComparison.OrdinalIgnoreCase))
            throw new GiteaException("只能删除文件，不能删除目录");
        if (string.IsNullOrWhiteSpace(sha)) throw new GiteaException("无法读取远端文件指纹");

        using var result = await SendJsonAsync(HttpMethod.Delete, repoApi + "/contents/" + escaped,
            new { sha, message, branch = branchName }, cancellationToken);
        var commitSha = result.RootElement.TryGetProperty("commit", out var commit)
            ? ReadString(commit, "sha")
            : "";
        return new GiteaCommitResult
        {
            Sha = commitSha,
            HtmlUrl = commitSha.Length == 0 ? "" : session.BaseUrl + "/" + repoSlug + "/commit/" + commitSha,
            FileCount = 1,
            Batches = 1
        };
    }


    public async Task<IReadOnlyList<GiteaTagInfo>> GetTagsAsync(string repoSlug, int limit = 50,
        CancellationToken cancellationToken = default)
    {
        var session = RequireSession();
        var url = RepoApi(session, repoSlug) + "/tags?limit=" + Math.Clamp(limit, 1, 100) + "&page=1";
        using var doc = await GetJsonAsync(url, cancellationToken);
        var result = new List<GiteaTagInfo>();
        if (doc.RootElement.ValueKind != JsonValueKind.Array) return result;
        foreach (var item in doc.RootElement.EnumerateArray())
        {
            if (item.ValueKind != JsonValueKind.Object) continue;
            var commit = item.TryGetProperty("commit", out var c) && c.ValueKind == JsonValueKind.Object ? c : default;
            result.Add(new GiteaTagInfo
            {
                Name = ReadString(item, "name"),
                Sha = ReadString(commit, "sha"),
                Time = FormatTime(ReadString(commit, "created"))
            });
        }
        return result;
    }

    /// <summary>
    /// 当前账号可见的仓库列表（含私有）。登录后用于把设置页的仓库下拉换成真实仓库，
    /// 避免写死示例仓库导致拉树 404/502。
    /// </summary>
    public async Task<IReadOnlyList<GiteaRepoInfo>> ListReposAsync(int limit = 50,
        CancellationToken cancellationToken = default)
    {
        var session = RequireSession();
        var url = session.BaseUrl + "/api/v1/user/repos?limit=" + Math.Clamp(limit, 1, 100) +
                  "&page=1&sort=updated";
        using var doc = await GetJsonAsync(url, cancellationToken);
        var result = new List<GiteaRepoInfo>();
        if (doc.RootElement.ValueKind != JsonValueKind.Array) return result;
        foreach (var item in doc.RootElement.EnumerateArray())
        {
            if (item.ValueKind != JsonValueKind.Object) continue;
            var owner = item.TryGetProperty("owner", out var o) && o.ValueKind == JsonValueKind.Object ? o : default;
            result.Add(new GiteaRepoInfo
            {
                FullName = ReadString(item, "full_name"),
                Name = ReadString(item, "name"),
                Owner = ReadString(owner, "login"),
                DefaultBranch = ReadString(item, "default_branch"),
                Private = item.TryGetProperty("private", out var p) && p.ValueKind == JsonValueKind.True,
                Description = ReadString(item, "description"),
                Updated = FormatTime(ReadString(item, "updated_at"))
            });
        }
        return result;
    }

    /// <summary>
    /// 一次提交写入多个文件。Gitea 1.22 没有 Git Data 写入接口（没有 create blob/tree/commit），
    /// 使用「修改多个文件」接口（POST /repos/{owner}/{repo}/contents）生成一个 commit；
    /// 远端已存在的文件自动转为 update（需要文件 sha）。targetRef 非空时以它为新分支名（搁置用）。
    /// </summary>
    public async Task<GiteaCommitResult> CommitFilesAsync(string repoSlug, string branch, string message,
        IReadOnlyList<ChangelistUploadFile> files, string? targetRef = null, CancellationToken cancellationToken = default,
        int batchSize = 100, long maxFileBytes = 0, Action<int, int>? onBatch = null)
    {
        if (files == null || files.Count == 0) throw new GiteaException("没有要提交的文件");
        var session = RequireSession();
        var repoApi = RepoApi(session, repoSlug);
        var branchName = Blank(branch, "main");

        var operations = new List<object>(files.Count);
        foreach (var file in files)
        {
            var isDelete = string.Equals(file.Action, "delete", StringComparison.OrdinalIgnoreCase);
            if (isDelete)
            {
                var deleteSha = await TryGetContentShaAsync(repoApi, file.Path, branchName, cancellationToken);
                if (string.IsNullOrWhiteSpace(deleteSha))
                    throw new GiteaException("远端不存在文件：" + file.Path, 404);
                operations.Add(new
                {
                    operation = "delete",
                    path = file.Path,
                    sha = deleteSha
                });
                continue;
            }
            if (maxFileBytes > 0 && file.Content.LongLength >= maxFileBytes)
                throw new GiteaException("文件 " + file.Path + " 超过单文件上限 " +
                                         (maxFileBytes / (1024 * 1024)) + " MB", 413);

            var existing = await TryGetContentShaAsync(repoApi, file.Path, branchName, cancellationToken);
            operations.Add(new
            {
                operation = existing == null ? "create" : "update",
                path = file.Path,
                content = Convert.ToBase64String(file.Content),
                sha = existing
            });
        }

        onBatch?.Invoke(1, 1);
        var request = new Dictionary<string, object?>
        {
            ["branch"] = branchName,
            ["message"] = message,
            ["files"] = operations
        };
        var newBranch = BranchNameFromTarget(targetRef);
        if (!string.IsNullOrWhiteSpace(newBranch)) request["new_branch"] = newBranch;

        using var doc = await SendJsonAsync(HttpMethod.Post, repoApi + "/contents", request, cancellationToken);
        var commit = doc.RootElement.TryGetProperty("commit", out var c) && c.ValueKind == JsonValueKind.Object
            ? c
            : default;
        var sha = ReadString(commit, "sha");
        if (string.IsNullOrWhiteSpace(sha)) throw new GiteaException("Gitea 未返回提交标识");
        var htmlUrl = ReadString(commit, "html_url");
        if (string.IsNullOrWhiteSpace(htmlUrl)) htmlUrl = session.BaseUrl + "/" + repoSlug + "/commit/" + sha;

        /* 响应里的 files[] 带每个文件提交后的 blob sha，记下来用于“远端是否已变化”。 */
        var shas = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        if (doc.RootElement.TryGetProperty("files", out var fileArray) && fileArray.ValueKind == JsonValueKind.Array)
        {
            foreach (var item in fileArray.EnumerateArray())
            {
                var path = ReadString(item, "path");
                var blobSha = ReadString(item, "sha");
                if (!string.IsNullOrWhiteSpace(path) && !string.IsNullOrWhiteSpace(blobSha))
                    shas[path] = blobSha;
            }
        }

        return new GiteaCommitResult
        {
            Sha = sha,
            HtmlUrl = htmlUrl,
            Batches = 1,
            FileCount = files.Count,
            Shas = shas
        };
    }


    public void Disconnect() => Session = null;
    public void Dispose() => _http.Dispose();

    private static List<GiteaCommitInfo> MapCommits(JsonElement root)
    {
        var result = new List<GiteaCommitInfo>();
        if (root.ValueKind != JsonValueKind.Array) return result;

        var total = root.GetArrayLength();
        var index = 0;
        foreach (var item in root.EnumerateArray())
        {
            if (item.ValueKind != JsonValueKind.Object) continue;
            var commit = item.TryGetProperty("commit", out var c) && c.ValueKind == JsonValueKind.Object ? c : default;
            var message = ReadString(commit, "message");
            var sha = ReadString(item, "sha");
            var info = new GiteaCommitInfo
            {
                Sha = sha,
                ShortSha = sha.Length > 7 ? sha[..7] : sha,
                Message = message,
                Description = FirstLine(message),
                Time = FormatTime(ReadString(commit, "author", "date")),
                HtmlUrl = ReadString(item, "html_url"),
                Cl = ParseCl(message)
            };
            if (item.TryGetProperty("author", out var author) && author.ValueKind == JsonValueKind.Object)
                info.Author = FirstNonEmpty(ReadString(author, "full_name"), ReadString(author, "login"));
            if (string.IsNullOrWhiteSpace(info.Author)) info.Author = ReadString(commit, "author", "name");

            var rev = total - index;
            if (item.TryGetProperty("files", out var files) && files.ValueKind == JsonValueKind.Array)
            {
                foreach (var file in files.EnumerateArray())
                {
                    info.Files.Add(new GiteaCommitFileInfo
                    {
                        Path = ReadString(file, "filename"),
                        Action = MapStatus(ReadString(file, "status")),
                        Rev = rev
                    });
                }
            }
            result.Add(info);
            index++;
        }
        return result;
    }


    private GiteaSession RequireSession()
    {
        return Session ?? throw new GiteaException("尚未连接 Gitea", 409);
    }

    private static string RepoApi(GiteaSession session, string repoSlug)
    {
        if (string.IsNullOrWhiteSpace(repoSlug) || !repoSlug.Contains('/'))
            throw new GiteaException("仓库标识不合法：" + repoSlug);
        return session.BaseUrl + "/api/v1/repos/" + repoSlug;
    }

    private async Task<JsonDocument> GetJsonAsync(string url, CancellationToken cancellationToken)
    {
        return await SendJsonAsync(HttpMethod.Get, url, null, cancellationToken);
    }

    private async Task<JsonDocument> SendJsonAsync(HttpMethod method, string url, object? body,
        CancellationToken cancellationToken)
    {
        var session = RequireSession();
        using var request = new HttpRequestMessage(method, url);
        if (!string.IsNullOrEmpty(session.AuthHeader))
            request.Headers.TryAddWithoutValidation("Authorization", session.AuthHeader);
        if (body != null)
        {
            request.Content = new StringContent(JsonSerializer.Serialize(body, RequestJsonOptions), Encoding.UTF8, "application/json");
        }
        HttpResponseMessage response;
        try
        {
            response = await _http.SendAsync(request, cancellationToken);
        }
        catch (TaskCanceledException) when (!cancellationToken.IsCancellationRequested)
        {
            /* 多个文件一次提交时 Gitea 可能较慢；60 秒会误判为失败（曾出现 500 Internal Server Error）。 */
            throw new GiteaException("Gitea 响应超时（5 分钟）：提交文件较多或实例繁忙，请稍后重试或减少单次文件数", 504);
        }
        catch (HttpRequestException ex)
        {
            throw new GiteaException("无法连接 Gitea：" + ex.Message, 502);
        }
        using (response)
        {
            var text = await response.Content.ReadAsStringAsync(cancellationToken);
            if (!response.IsSuccessStatusCode)
            {
                throw new GiteaException(
                    "Gitea 返回 HTTP " + (int)response.StatusCode + "：" + (Truncate(text, 300) ?? ""),
                    (int)response.StatusCode);
            }
            return JsonDocument.Parse(string.IsNullOrWhiteSpace(text) ? "{}" : text);
        }
    }

    /// <summary>读取远端文件 sha；不存在返回 null，路径是目录则拒绝。</summary>
    /// <summary>读取单个文件在指定 ref 上的 blob sha（用于状态机判断远端是否变化）。</summary>
    public async Task<string?> GetContentShaAsync(string repoSlug, string repoPath, string reference,
        CancellationToken cancellationToken = default)
    {
        var session = RequireSession();
        return await TryGetContentShaAsync(RepoApi(session, repoSlug), repoPath, reference, cancellationToken);
    }

    private async Task<string?> TryGetContentShaAsync(string repoApi, string repoPath, string branch,
        CancellationToken cancellationToken)
    {
        var escaped = string.Join("/", repoPath.Split('/').Select(Uri.EscapeDataString));
        try
        {
            using var doc = await GetJsonAsync(repoApi + "/contents/" + escaped + "?ref=" +
                                               Uri.EscapeDataString(branch), cancellationToken);
            var root = doc.RootElement;
            if (root.ValueKind == JsonValueKind.Array)
                throw new GiteaException("路径是目录，无法作为文件提交：" + repoPath, 422);
            if (root.ValueKind == JsonValueKind.Object &&
                string.Equals(ReadString(root, "type"), "file", StringComparison.OrdinalIgnoreCase))
            {
                var sha = ReadString(root, "sha");
                if (!string.IsNullOrWhiteSpace(sha)) return sha;
            }
            return null;
        }
        catch (GiteaException ex) when (ex.Status == 404)
        {
            return null;
        }
    }

    /// <summary>把 refs/heads/foo 或 refs/depotdesk/shelved/CL-1 归一为新分支名。</summary>
    private static string BranchNameFromTarget(string? targetRef)
    {
        if (string.IsNullOrWhiteSpace(targetRef)) return "";
        var value = targetRef.Trim();
        if (value.StartsWith("refs/heads/", StringComparison.OrdinalIgnoreCase))
            value = value["refs/heads/".Length..];
        else if (value.StartsWith("refs/", StringComparison.OrdinalIgnoreCase))
            value = value["refs/".Length..];
        return value.Trim('/');
    }

    private static string ReadString(JsonElement element, string name)
    {
        if (element.ValueKind != JsonValueKind.Object) return "";
        if (!element.TryGetProperty(name, out var value) || value.ValueKind != JsonValueKind.String) return "";
        return value.GetString() ?? "";
    }

    private static string ReadString(JsonElement element, string parent, string child)
    {
        if (element.ValueKind != JsonValueKind.Object) return "";
        if (!element.TryGetProperty(parent, out var value) || value.ValueKind != JsonValueKind.Object) return "";
        return ReadString(value, child);
    }

    private static long ReadLong(JsonElement element, string name)
    {
        if (element.ValueKind != JsonValueKind.Object) return 0;
        if (!element.TryGetProperty(name, out var value) || value.ValueKind != JsonValueKind.Number) return 0;
        return value.TryGetInt64(out var number) ? number : 0;
    }

    private static string FirstLine(string? value)
    {
        if (string.IsNullOrWhiteSpace(value)) return "";
        var index = value.IndexOfAny(new[] { '\r', '\n' });
        return (index < 0 ? value : value[..index]).Trim();
    }

    private static string FirstNonEmpty(params string[] values)
    {
        foreach (var value in values)
            if (!string.IsNullOrWhiteSpace(value)) return value.Trim();
        return "";
    }

    private static string MapStatus(string? status)
    {
        return (status ?? "").Trim().ToLowerInvariant() switch
        {
            "added" => "add",
            "deleted" => "delete",
            "renamed" => "modify",
            _ => "modify"
        };
    }

    private static string FormatTime(string? raw)
    {
        if (DateTimeOffset.TryParse(raw, out var value)) return value.ToLocalTime().ToString("yyyy-MM-dd HH:mm");
        return raw ?? "";
    }

    private static int ParseCl(string? message)
    {
        var match = System.Text.RegularExpressions.Regex.Match(message ?? "", @"CL-?(\d+)",
            System.Text.RegularExpressions.RegexOptions.IgnoreCase);
        return match.Success && int.TryParse(match.Groups[1].Value, out var number) ? number : 0;
    }

    private static string Blank(string? value, string fallback)
    {
        return string.IsNullOrWhiteSpace(value) ? fallback : value.Trim();
    }

    private static string? Truncate(string? value, int max)
    {
        if (string.IsNullOrEmpty(value)) return value;
        return value.Length <= max ? value : value[..max];
    }
}
