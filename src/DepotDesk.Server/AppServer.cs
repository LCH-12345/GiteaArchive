using System.Diagnostics;
using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using DepotDesk.Core;
using Microsoft.AspNetCore.Hosting.Server;
using Microsoft.AspNetCore.Hosting.Server.Features;
using Microsoft.Extensions.FileProviders;
using Microsoft.Extensions.Logging;

namespace DepotDesk.Server;

/// <summary>
/// 本地代理：托管原型前端 + 文件落盘/只读/自检/Gitea 连接测试 API。
/// 只监听 127.0.0.1，API 需要页面注入的一次性 token。
/// </summary>
public sealed class AppServer : IAsyncDisposable
{
    private static readonly Regex RepoPattern = new(@"^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$", RegexOptions.Compiled);

    private readonly WebApplication _app;
    private readonly StateStore _store;
    private readonly ChangelistStore _changelists;
    private readonly FileLoggerProvider _fileLogger;
    private readonly ErrorLogStore _errors;

    /* docs/09：tree 只用于计算状态，3 秒缓存避免 locals 与 tree 两个请求重复打 Gitea。 */
    private (DateTime At, string Repo, string Branch, IReadOnlyList<GiteaTreeEntry> Files)? _treeCache;

    /* 版本号上限来自 Gitea 文件历史条数；按仓库缓存 30 秒，提交后强制刷新。 */
    private (DateTime At, string Repo, string Branch, Dictionary<string, int> Counts)? _historyCounts;
    private static readonly TimeSpan HistoryCountsTtl = TimeSpan.FromSeconds(30);

    private AppServer(WebApplication app, AppServerOptions options, StateStore store, FileLoggerProvider fileLogger)
    {
        _app = app;
        Options = options;
        _store = store;
        _changelists = new ChangelistStore(store, options.StateDir);
        _fileLogger = fileLogger;
        _errors = new ErrorLogStore(options.StateDir);
        Token = Convert.ToHexString(RandomNumberGenerator.GetBytes(16)).ToLowerInvariant();
        Gitea = new GiteaClient();
    }

    public AppServerOptions Options { get; }
    public StateStore Store => _store;
    public ChangelistStore Changelists => _changelists;
    public GiteaClient Gitea { get; }
    public string Token { get; }
    public string Url { get; private set; } = "";
    public SelfCheckReport SelfCheck { get; private set; } = new();
    public string Version => "1.3.3";

    /* 本地强制单文件上限：必须小于 50 MB，与 Gitea 实例限额取较小值。 */
    private const int MaxUploadFileMb = 50;

    private static int EffectiveFileSizeMb(GiteaLimits limits)
        => Math.Max(1, Math.Min(MaxUploadFileMb, limits.FileSizeMb));

    public static async Task<AppServer> StartAsync(AppServerOptions options, CancellationToken cancellationToken = default)
    {
        if (string.IsNullOrWhiteSpace(options.WebRoot) || !Directory.Exists(options.WebRoot))
            throw new DirectoryNotFoundException("Web 资源目录不存在：" + options.WebRoot);
        if (string.IsNullOrWhiteSpace(options.StateDir))
            throw new ArgumentException("StateDir 不能为空", nameof(options));

        Directory.CreateDirectory(options.StateDir);
        var store = new StateStore(options.StateDir);
        var fileLogger = new FileLoggerProvider(options.StateDir);

        var builder = WebApplication.CreateBuilder(new WebApplicationOptions
        {
            Args = Array.Empty<string>(),
            ContentRootPath = options.WebRoot
        });
        builder.WebHost.ConfigureKestrel(kestrel => kestrel.Listen(IPAddress.Loopback, options.Port));
        builder.Logging.ClearProviders();
        builder.Logging.AddProvider(fileLogger);
        builder.Logging.SetMinimumLevel(LogLevel.Information);
        builder.Services.ConfigureHttpJsonOptions(json =>
            json.SerializerOptions.PropertyNamingPolicy = JsonNamingPolicy.CamelCase);

        var app = builder.Build();
        var server = new AppServer(app, options, store, fileLogger);
        await server.ConfigurePipelineAsync(cancellationToken);
        return server;
    }

    private async Task ConfigurePipelineAsync(CancellationToken cancellationToken)
    {
        // 0) 未处理异常统一记入「报错日志」，并返回可读的 500（而不是空白 Internal Server Error）。
        _app.Use(async (context, next) =>
        {
            try
            {
                await next();
            }
            catch (Exception ex)
            {
                _errors.Append("error", "server", ex.GetType().Name + ": " + ex.Message, ex.ToString());
                if (!context.Response.HasStarted)
                {
                    context.Response.Clear();
                    context.Response.StatusCode = StatusCodes.Status500InternalServerError;
                    await context.Response.WriteAsJsonAsync(new
                    {
                        ok = false,
                        error = "internal",
                        message = "本地代理异常：" + ex.Message
                    });
                }
            }
        });

        // 1) 首页：向原型注入本进程 token（页面内 native.js 读取）。
        _app.Use(async (context, next) =>
        {
            var path = context.Request.Path.Value ?? "";
            if ((path == "/" || path.Equals("/index.html", StringComparison.OrdinalIgnoreCase)) &&
                (HttpMethods.IsGet(context.Request.Method) || HttpMethods.IsHead(context.Request.Method)))
            {
                await ServeIndexAsync(context);
                return;
            }
            await next();
        });

        // 2) 静态资源（app.js / styles.css / native.js ...）。
        _app.UseStaticFiles(new StaticFileOptions
        {
            FileProvider = new PhysicalFileProvider(Options.WebRoot),
            OnPrepareResponse = ctx => ctx.Context.Response.Headers.CacheControl = "no-store"
        });

        // 3) API 防护：只接受本机页面携带 token 的请求。
        _app.Use(async (context, next) =>
        {
            if (context.Request.Path.StartsWithSegments("/api") &&
                !context.Request.Path.Equals("/api/health", StringComparison.OrdinalIgnoreCase))
            {
                if (!string.Equals(context.Request.Headers["X-Depot-Token"].ToString(), Token, StringComparison.Ordinal))
                {
                    context.Response.StatusCode = StatusCodes.Status401Unauthorized;
                    await context.Response.WriteAsJsonAsync(new { ok = false, error = "unauthorized" });
                    return;
                }
                var origin = context.Request.Headers.Origin.ToString();
                if (!string.IsNullOrEmpty(origin) &&
                    Uri.TryCreate(origin, UriKind.Absolute, out var originUri) &&
                    Uri.TryCreate(Url, UriKind.Absolute, out var selfUri) &&
                    !string.Equals(originUri.Authority, selfUri.Authority, StringComparison.OrdinalIgnoreCase))
                {
                    context.Response.StatusCode = StatusCodes.Status403Forbidden;
                    await context.Response.WriteAsJsonAsync(new { ok = false, error = "forbidden_origin" });
                    return;
                }
            }
            await next();
        });

        MapEndpoints();

        await _app.StartAsync(cancellationToken);
        var addresses = _app.Services.GetRequiredService<IServer>()
            .Features.Get<IServerAddressesFeature>()?.Addresses;
        Url = addresses?.FirstOrDefault() ?? "http://127.0.0.1";
        _app.Logger.LogInformation("GiteaArchive local agent listening on {Url}", Url);

        if (!string.IsNullOrWhiteSpace(Options.RootOverride))
        {
            _store.Mutate(state =>
            {
                state.Workspace.Root = PathRules.NormalizeRoot(Options.RootOverride);
                return 0;
            });
        }

        var root = _store.Read(state => state.Workspace.Root);
        if (!IsUsableRoot(root))
        {
            var fallback = DefaultRoot();
            _app.Logger.LogWarning("工作区根 {Root} 不可用，已切换到默认目录 {Fallback}", root, fallback);
            _store.Mutate(state =>
            {
                state.Workspace.Root = fallback;
                return 0;
            });
            root = fallback;
        }
        SelfCheck = SelfCheckRunner.Run(Options.StateDir, root, Options.DriverVersion, Url);
    }

    private void MapEndpoints()
    {
        _app.MapGet("/api/health", () => Results.Ok(new
        {
            ok = true,
            app = "GiteaArchive",
            version = Version,
            mode = Options.Mode,
            url = Url
        }));

        _app.MapGet("/api/bootstrap", () => Results.Ok(BuildBootstrap()));

        _app.MapPut("/api/settings", (SettingsRequest request) => SaveSettings(request));

        _app.MapGet("/api/state", () => Results.Ok(_store.Read(state => state)));

        // 登录页回填：地址与账号落盘到 state.json（不含密码），换端口 / 重启后仍能记住。
        _app.MapGet("/api/login-hint", () => Results.Ok(_store.Read(state => new
        {
            url = state.Workspace.LoginUrl,
            user = state.Workspace.LoginUser
        })));

        _app.MapPost("/api/login-hint", (LoginHintRequest request) =>
        {
            var url = (request.Url ?? "").Trim();
            var user = (request.User ?? "").Trim();
            _store.Mutate(state =>
            {
                state.Workspace.LoginUrl = url;
                state.Workspace.LoginUser = user;
                return true;
            });
            return Results.Ok(new { ok = true, url, user });
        });

        _app.MapGet("/api/files/locals", ListLocalsAsync);

        _app.MapPost("/api/files/latest", LatestFileAsync);

        _app.MapPost("/api/download", DownloadAsync);

        _app.MapGet("/api/changelists", () => Results.Ok(new
        {
            ok = true,
            changelists = _changelists.List(),
            limits = LimitsPayload()
        }));

        _app.MapPost("/api/changelists", (CreateChangelistRequest request) => CreateChangelist(request));

        _app.MapPut("/api/changelists/{number:int}", (int number, UpdateChangelistRequest request) =>
            UpdateChangelist(number, request));

        _app.MapDelete("/api/changelists/{number:int}", (int number) =>
        {
            _changelists.Delete(number);
            return Results.Ok(new { ok = true });
        });

        _app.MapPost("/api/changelists/{number:int}/remove-file", (int number, RemoveChangelistFileRequest request) =>
        {
            try { return Results.Ok(new { ok = true, changelist = _changelists.RemoveFile(number, request.Path ?? "") }); }
            catch (ChangelistException ex) { return ChangelistError(ex); }
            catch (PathRuleException ex) { return Error(422, "invalid_path", "path", ex.Message); }
        });

        _app.MapPost("/api/changelists/{number:int}/submit", SubmitChangelistAsync);

        _app.MapPost("/api/changelists/{number:int}/shelve", ShelveChangelistAsync);

        _app.MapPost("/api/changelists/{number:int}/unshelve", (int number) =>
        {
            try { return Results.Ok(new { ok = true, changelist = _changelists.Unshelve(number) }); }
            catch (ChangelistException ex) { return ChangelistError(ex); }
        });

        _app.MapGet("/api/gitea/tree", ListTreeAsync);

        _app.MapGet("/api/gitea/history", ListHistoryAsync);

        _app.MapGet("/api/gitea/tags", ListTagsAsync);

        _app.MapGet("/api/gitea/repos", ListReposAsync);

        _app.MapGet("/api/gitea/limits", RefreshLimitsAsync);

        _app.MapGet("/api/gitea/file-history", FileHistoryAsync);

        _app.MapGet("/api/gitea/diff", DiffAsync);

        _app.MapPost("/api/gitea/download-tag", DownloadTagAsync);

        _app.MapPost("/api/gitea/delete", DeleteRemoteAsync);

        _app.MapPost("/api/files/readonly", (ReadonlyRequest request) => SetReadOnly(request));

        /* 原生选择框只回传路径；真实大小由本地代理读文件系统，避免前端一律显示 1.0 KB。 */
        _app.MapPost("/api/files/stat", (StatFilesRequest request) =>
        {
            var list = new List<object>();
            foreach (var raw in request.Paths ?? Array.Empty<string>())
            {
                var exists = false;
                long size = 0;
                try
                {
                    var path = Path.GetFullPath(raw);
                    exists = File.Exists(path);
                    if (exists) size = new FileInfo(path).Length;
                }
                catch (Exception) { }
                list.Add(new { path = raw, exists, size });
            }
            return Results.Ok(new { ok = true, files = list });
        });

        _app.MapGet("/api/logs", (int? limit) =>
            Results.Ok(new { ok = true, entries = _errors.List(limit ?? 200), file = _errors.FilePath }));

        _app.MapDelete("/api/logs", () =>
        {
            var cleared = _errors.Clear();
            return Results.Ok(new { ok = true, cleared });
        });

        _app.MapPost("/api/logs", (ClientLogRequest request) =>
        {
            _errors.Append(request.Level ?? "error", request.Source ?? "web",
                request.Message ?? "", request.Detail);
            return Results.Ok(new { ok = true });
        });

        _app.MapPost("/api/open", (OpenRequest request) => OpenPath(request));

        _app.MapPost("/api/gitea/test", async (GiteaTestRequest request, CancellationToken ct) =>
        {
            var result = await Gitea.TestAsync(request.Url, request.User, request.Secret, request.AuthType, ct);
            if (result.Ok)
            {
                // 登录成功顺手读一次实例限额，供上传前预检。
                try
                {
                    var workspace = _store.Read(state => state.Workspace);
                    if (RepoPattern.IsMatch(workspace.Repo))
                        await Gitea.GetLimitsAsync(workspace.Repo, ct);
                }
                catch (GiteaException) { }
            }
            return Results.Ok(new
            {
                ok = result.Ok,
                url = result.Url,
                version = result.Version,
                login = result.Login,
                displayName = result.DisplayName,
                status = result.Status,
                error = result.Error
            });
        });

        _app.MapPost("/api/gitea/disconnect", () =>
        {
            Gitea.Disconnect();
            return Results.Ok(new { ok = true });
        });

        _app.MapPost("/api/selfcheck", () =>
        {
            var root = _store.Read(state => state.Workspace.Root);
            SelfCheck = SelfCheckRunner.Run(Options.StateDir, root, Options.DriverVersion, Url);
            return Results.Ok(SelfCheck);
        });
    }

    private object BuildBootstrap()
    {
        var state = _store.Read(s => s);
        var defaultRoot = !string.IsNullOrWhiteSpace(Options.RootOverride) && IsUsableRoot(Options.RootOverride)
            ? PathRules.NormalizeRoot(Options.RootOverride)
            : DefaultRoot();
        var locals = state.Files
            .OrderBy(pair => pair.Key, StringComparer.OrdinalIgnoreCase)
            .Select(pair => LocalScanner.Inspect(pair.Key, pair.Value))
            .ToList();
        return new
        {
            ok = true,
            version = Version,
            mode = Options.Mode,
            driverVersion = Options.DriverVersion,
            workspace = new
            {
                root = state.Workspace.Root,
                repo = state.Workspace.Repo,
                branch = state.Workspace.Branch,
                syncedCl = state.Workspace.SyncedCl,
                defaultRoot = defaultRoot
            },
            locals,
            changelists = state.Changelists
                .OrderByDescending(c => c.Number)
                .ToList(),
            limits = LimitsPayload(),
            selfcheck = SelfCheck,
            gitea = new
            {
                connected = Gitea.Session != null,
                url = Gitea.Session?.BaseUrl,
                user = Gitea.Session?.User,
                version = Gitea.Version
            },
            stateFile = _store.FilePath
        };
    }

    /// <summary>默认工作区根：文档\DepotDesk（磁盘根目录通常不可写，不能作为默认值）。</summary>
    private static string DefaultRoot()
    {
        var docs = Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments);
        if (string.IsNullOrWhiteSpace(docs)) docs = Environment.GetFolderPath(Environment.SpecialFolder.UserProfile);
        if (string.IsNullOrWhiteSpace(docs)) docs = Path.GetTempPath();
        var dir = Path.Combine(docs, "DepotDesk");
        try
        {
            Directory.CreateDirectory(dir);
            return PathRules.NormalizeRoot(dir);
        }
        catch
        {
            var fallback = Path.Combine(Path.GetTempPath(), "DepotDesk");
            Directory.CreateDirectory(fallback);
            return PathRules.NormalizeRoot(fallback);
        }
    }

    /// <summary>根必须是真实目录且可写；磁盘根允许设置（是否可写由用户自行承担）。</summary>
    private static bool IsUsableRoot(string? root)
    {
        if (string.IsNullOrWhiteSpace(root)) return false;
        if (PathRules.IsDriveRoot(root)) return Directory.Exists(root);
        try
        {
            var full = PathRules.NormalizeRoot(root);
            Directory.CreateDirectory(full);
            var probe = Path.Combine(full, ".depotdesk-write-probe-" + Guid.NewGuid().ToString("N") + ".tmp");
            File.WriteAllText(probe, "ok");
            File.Delete(probe);
            return true;
        }
        catch
        {
            return false;
        }
    }

    private object LimitsPayload()
    {
        var limits = Gitea.Limits;
        return new
        {
            filesPerBatch = limits.FilesPerBatch,
            fileSizeMb = EffectiveFileSizeMb(limits),
            source = limits.Source
        };
    }

    private List<LocalFileInfo> BuildLocals(StateFile state)
    {
        return state.Files
            .OrderBy(pair => pair.Key, StringComparer.OrdinalIgnoreCase)
            .Select(pair => LocalScanner.Inspect(pair.Key, pair.Value))
            .ToList();
    }

    private IResult SaveSettings(SettingsRequest request)
    {
        string root;
        try
        {
            root = PathRules.NormalizeRoot(request.Root);
            if (!IsUsableRoot(root))
                return Error(422, "invalid_root", "root", "工作区根不可写：" + root);
        }
        catch (Exception ex) when (ex is PathRuleException or IOException or UnauthorizedAccessException)
        {
            return Error(422, "invalid_root", "root", "工作区根不可用：" + ex.Message);
        }

        var repo = (request.Repo ?? "").Trim();
        if (!RepoPattern.IsMatch(repo))
            return Error(422, "invalid_repo", "repo", "仓库需为 owner/name 形式，例如 studio/ui-kit");

        var branch = string.IsNullOrWhiteSpace(request.Branch) ? "main" : request.Branch.Trim();
        if (branch.Contains(' ') || branch.Contains(".."))
            return Error(422, "invalid_branch", "branch", "分支名不合法");

        var state = _store.Mutate(current =>
        {
            current.Workspace.Root = root;
            current.Workspace.Repo = repo;
            current.Workspace.Branch = branch;
            return current;
        });

        SelfCheck = SelfCheckRunner.Run(Options.StateDir, state.Workspace.Root, Options.DriverVersion, Url);
        return Results.Ok(new
        {
            ok = true,
            workspace = new { root = state.Workspace.Root, repo = state.Workspace.Repo, branch = state.Workspace.Branch },
            selfcheck = SelfCheck
        });
    }

    private async Task<IResult> DownloadAsync(DownloadRequest request, CancellationToken cancellationToken)
    {
        StateFile state;
        try
        {
            state = _store.Read(s => s);
            var repoPath = PathRules.RepoPathFromSource(request.Path, state.Workspace.Root);
            var policy = FileLanding.ParsePolicy(request.Policy);
            if (policy == DownloadPolicy.Ask) policy = DownloadPolicy.Overwrite;
            var reference = string.IsNullOrWhiteSpace(request.Ref) ? state.Workspace.Branch : request.Ref.Trim();

            var placeholder = true;
            string? remoteError = null;
            byte[] content;
            if (Gitea.Session != null)
            {
                try
                {
                    content = await Gitea.GetRawAsync(state.Workspace.Repo, repoPath, reference, cancellationToken);
                    placeholder = false;
                }
                catch (GiteaException ex)
                {
                    remoteError = ex.Message;
                    content = PlaceholderContent(request.Path ?? repoPath, repoPath, remoteError);
                }
            }
            else
            {
                remoteError = "尚未连接 Gitea";
                content = PlaceholderContent(request.Path ?? repoPath, repoPath, remoteError);
            }

            var landing = FileLanding.Land(state.Workspace.Root, repoPath, content, policy);
            if (landing.Skipped)
            {
                return Results.Ok(new
                {
                    ok = true,
                    skipped = true,
                    target = landing.TargetPath,
                    repoPath,
                    message = "文件已存在，按跳过策略未覆盖"
                });
            }

            /* 记下远端 blob sha，供状态机判断“远端是否已变化”（docs/09 §3）。 */
            var downloadedSha = "";
            if (Gitea.Session != null && !placeholder)
            {
                try
                {
                    downloadedSha = await Gitea.GetContentShaAsync(state.Workspace.Repo, repoPath, reference,
                        cancellationToken) ?? "";
                }
                catch (GiteaException)
                {
                    /* sha 读不到不影响落盘，状态退回版本号判断。 */
                }
            }
            var revNow = request.Rev > 0
                ? request.Rev
                : (state.Revisions.TryGetValue(repoPath, out var headRev) && headRev > 0 ? headRev : 1);
            /* 版本号上限以 Gitea 该文件历史条数为准（docs/09 §2）。 */
            var counts = await HistoryCountsAsync(cancellationToken);
            var maxRev = counts.TryGetValue(repoPath, out var remoteRev) && remoteRev > 0
                ? remoteRev
                : Math.Max(1, revNow);
            var localRev = request.Rev > 0 ? Math.Min(maxRev, request.Rev) : maxRev;
            /* 下载的是旧版本时，HEAD 的 blob sha 不代表本地内容，留空让状态机按版本号判断。 */
            if (localRev < maxRev) downloadedSha = "";

            var entry = new FileEntry
            {
                LocalRev = localRev,
                MaxRev = maxRev,
                Readonly = true,
                LandedPath = landing.TargetPath,
                Sha256 = landing.Sha256,
                RemoteSha = downloadedSha,
                SourcePath = request.Path ?? repoPath,
                Size = landing.Size,
                Placeholder = placeholder,
                LandedAt = DateTimeOffset.Now.ToString("O")
            };
            _store.Mutate(current =>
            {
                StateFile.SetFile(current.Files, repoPath, entry);
                return 0;
            });
            InvalidateTreeCache();

            return Results.Ok(new
            {
                ok = true,
                skipped = false,
                target = landing.TargetPath,
                repoPath,
                size = landing.Size,
                sha256 = landing.Sha256,
                placeholder,
                remoteError,
                backup = landing.BackupPath
            });
        }
        catch (PathRuleException ex)
        {
            return Error(422, "invalid_path", "path", ex.Message);
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            return Error(409, "write_failed", "path", "写入失败：" + ex.Message);
        }
    }

    private IResult SetReadOnly(ReadonlyRequest request)
    {
        try
        {
            var state = _store.Read(s => s);
            var repoPath = PathRules.NormalizeRelative(request.Path);
            var target = PathRules.ResolveTarget(state.Workspace.Root, repoPath);
            if (!File.Exists(target)) return Error(404, "not_found", "path", "本地文件不存在：" + target);
            FileLanding.SetReadOnly(target, request.ReadOnly);
            FileEntry? entry = null;
            _store.Mutate(current =>
            {
                if (StateFile.TryGetFile(current.Files, repoPath, out var found))
                {
                    found.Readonly = request.ReadOnly;
                    entry = found;
                }
                return 0;
            });
            var info = entry == null ? null : LocalScanner.Inspect(repoPath, entry);
            return Results.Ok(new { ok = true, readOnly = request.ReadOnly, file = info });
        }
        catch (PathRuleException ex)
        {
            return Error(422, "invalid_path", "path", ex.Message);
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            return Error(409, "attribute_failed", "path", "修改只读属性失败：" + ex.Message);
        }
    }

    private IResult OpenPath(OpenRequest request)
    {
        try
        {
            var state = _store.Read(s => s);
            var root = state.Workspace.Root;
            if (string.IsNullOrWhiteSpace(root) || !Directory.Exists(root))
                return Error(404, "no_root", "root", "尚未设置可用的工作区根目录");
            string target;
            if (System.IO.Path.IsPathRooted(request.Path))
            {
                target = System.IO.Path.GetFullPath(request.Path!);
                if (!PathRules.IsUnderRoot(root, target))
                    return Error(422, "outside_root", "path", "只能打开工作区根下的文件");
            }
            else
            {
                target = PathRules.ResolveTarget(root, PathRules.NormalizeRelative(request.Path));
            }
            /* 打开文件所在文件夹；文件不存在时退回工作区根，两者是同一个动作。 */
            var dir = File.Exists(target)
                ? System.IO.Path.GetDirectoryName(target)
                : (Directory.Exists(target) ? target : root);
            if (string.IsNullOrWhiteSpace(dir) || !Directory.Exists(dir)) dir = root;
            Process.Start(new ProcessStartInfo
            {
                FileName = "explorer.exe",
                Arguments = "\"" + dir + "\"",
                UseShellExecute = true
            });
            return Results.Ok(new { ok = true, target = dir });
        }
        catch (PathRuleException ex)
        {
            return Error(422, "invalid_path", "path", ex.Message);
        }
        catch (Exception ex)
        {
            return Error(500, "open_failed", "path", "打开资源管理器失败：" + ex.Message);
        }
    }

    private IResult CreateChangelist(CreateChangelistRequest request)
    {
        try
        {
            var files = new List<ChangelistUploadFile>();
            foreach (var file in request.Files ?? new List<StageFileRequest>())
            {
                var action = (file.Action ?? "add").Trim().ToLowerInvariant();
                if (action == "delete")
                {
                    /* 删除任务只记路径，提交时再取远端指纹。 */
                    files.Add(new ChangelistUploadFile
                    {
                        Path = file.Path ?? "",
                        SourcePath = file.SourcePath ?? "",
                        Action = "delete",
                        Content = Array.Empty<byte>()
                    });
                    continue;
                }

                byte[] content;
                if (!string.IsNullOrEmpty(file.Data))
                {
                    try { content = Convert.FromBase64String(file.Data); }
                    catch (FormatException) { return Error(422, "invalid_data", "files", "文件内容不是合法的 base64"); }
                }
                else if (!string.IsNullOrWhiteSpace(file.SourcePath) && Path.IsPathRooted(file.SourcePath) &&
                         File.Exists(file.SourcePath))
                {
                    /* 桌面端通过原生文件选择框拿到真实路径时，由本地代理直接读盘，避免把大文件塞进 base64。 */
                    try { content = File.ReadAllBytes(file.SourcePath); }
                    catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
                    {
                        return Error(422, "invalid_source", "files",
                            "读取源文件失败：" + file.SourcePath + "（" + ex.Message + "）");
                    }
                }
                else
                {
                    return Error(422, "invalid_data", "files",
                        "文件内容为空，且源路径不存在：" + (file.SourcePath ?? ""));
                }
                files.Add(new ChangelistUploadFile
                {
                    Path = file.Path ?? "",
                    SourcePath = file.SourcePath ?? "",
                    Action = action,
                    Content = content
                });
            }

            var author = Gitea.Session?.User;
            var record = _changelists.Create(request.Description, author, files);
            return Results.Ok(new { ok = true, changelist = record });
        }
        catch (ChangelistException ex)
        {
            return ChangelistError(ex);
        }
        catch (PathRuleException ex)
        {
            return Error(422, "invalid_path", "path", ex.Message);
        }
    }

    private IResult UpdateChangelist(int number, UpdateChangelistRequest request)
    {
        try
        {
            var record = _changelists.UpdateDescription(number, request.Description);
            return Results.Ok(new { ok = true, changelist = record });
        }
        catch (ChangelistException ex)
        {
            return ChangelistError(ex);
        }
    }

    private async Task<IResult> SubmitChangelistAsync(int number, CancellationToken cancellationToken)
    {
        var record = _changelists.Get(number);
        if (record == null) return Error(404, "not_found", "number", "变更列表不存在");
        if (Gitea.Session == null)
            return Error(409, "gitea_not_connected", "gitea", "请先在连接与设置页登录 Gitea，再提交变更列表");
        try
        {
            var workspace = _store.Read(state => state.Workspace);
            var files = _changelists.ReadFiles(number);
            var message = BuildCommitMessage(record, files.Count, workspace.Root, null);
            var limits = Gitea.Limits;
            var result = await Gitea.CommitFilesAsync(workspace.Repo, workspace.Branch, message, files, null,
                cancellationToken, limits.FilesPerBatch, (long)EffectiveFileSizeMb(limits) * 1024 * 1024);
            _changelists.MarkSubmitted(number, result.Sha);
            /* 提交后版本号以 Gitea 历史为准：刷新缓存，下一次 tree 直接显示新上限。 */
            var counts = await HistoryCountsAsync(cancellationToken, true);
            /* 记录每个路径的提交次数（网盘版本号），删除类任务同时清掉。 */
            var revisionPaths = files
                .Where(f => !string.Equals(f.Action, "delete", StringComparison.OrdinalIgnoreCase))
                .Select(f => f.Path)
                .ToList();
            var removedPaths = files
                .Where(f => string.Equals(f.Action, "delete", StringComparison.OrdinalIgnoreCase))
                .Select(f => f.Path)
                .ToList();
            _store.Mutate(current =>
            {
                foreach (var repoPath in revisionPaths)
                {
                    var key = current.Revisions.Keys.FirstOrDefault(k =>
                        string.Equals(k, repoPath, StringComparison.OrdinalIgnoreCase));
                    var next = counts.TryGetValue(repoPath, out var remoteCount) && remoteCount > 0
                        ? remoteCount
                        : (key == null ? 1 : current.Revisions[key] + 1);
                    if (key == null) current.Revisions[repoPath] = next;
                    else current.Revisions[key] = next;
                    if (StateFile.TryGetFile(current.Files, repoPath, out var entry))
                        entry.MaxRev = Math.Max(entry.MaxRev, next);
                    /* 记下这一版的 blob sha，下一次 tree/locals 才能判出 remoteChanged。 */
                    if (result.Shas.TryGetValue(repoPath, out var blobSha) &&
                        StateFile.TryGetFile(current.Files, repoPath, out var shaEntry))
                        shaEntry.RemoteSha = blobSha;
                    /* 上传成功后本地就是这一版：状态对齐并强制只读。 */
                    var localTarget = PathRules.ResolveTarget(current.Workspace.Root, repoPath);
                    if (!File.Exists(localTarget)) continue;
                    try
                    {
                        FileLanding.SetReadOnly(localTarget, true);
                        var info = new FileInfo(localTarget);
                        if (StateFile.TryGetFile(current.Files, repoPath, out var landed))
                        {
                            landed.LocalRev = next;
                            landed.MaxRev = Math.Max(landed.MaxRev, next);
                            landed.Readonly = true;
                            landed.LandedPath = localTarget;
                            landed.Sha256 = FileLanding.HashOf(localTarget);
                            landed.Size = info.Length;
                            landed.Placeholder = false;
                        }
                        else
                        {
                            current.Files[repoPath] = new FileEntry
                            {
                                LocalRev = next,
                                MaxRev = next,
                                Readonly = true,
                                LandedPath = localTarget,
                                Sha256 = FileLanding.HashOf(localTarget),
                                Size = info.Length,
                                Placeholder = false,
                                LandedAt = DateTime.Now.ToString("yyyy-MM-dd HH:mm")
                            };
                        }
                    }
                    catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
                    {
                        /* 本地文件被占用时不影响提交结果，只保留版本号。 */
                    }
                }
                foreach (var repoPath in removedPaths)
                {
                    var key = current.Revisions.Keys.FirstOrDefault(k =>
                        string.Equals(k, repoPath, StringComparison.OrdinalIgnoreCase));
                    if (key != null) current.Revisions.Remove(key);
                }
                return 0;
            });
            /* 删除类任务提交成功后，本地索引里也不应再保留这些文件。 */
            var deleted = files
                .Where(f => string.Equals(f.Action, "delete", StringComparison.OrdinalIgnoreCase))
                .Select(f => f.Path)
                .ToList();
            if (deleted.Count > 0)
            {
                _store.Mutate(current =>
                {
                    foreach (var repoPath in deleted)
                    {
                        var key = current.Files.Keys.FirstOrDefault(k =>
                            string.Equals(k, repoPath, StringComparison.OrdinalIgnoreCase));
                        if (key != null) current.Files.Remove(key);
                    }
                    return 0;
                });
            }
            InvalidateTreeCache();
            return Results.Ok(new
            {
                ok = true,
                cl = number,
                sha = result.Sha,
                htmlUrl = result.HtmlUrl,
                batches = result.Batches,
                fileCount = result.FileCount,
                limits = LimitsPayload()
            });
        }
        catch (ChangelistException ex)
        {
            return ChangelistError(ex);
        }
        catch (GiteaException ex)
        {
            return GiteaError(ex);
        }
    }

    private async Task<IResult> ShelveChangelistAsync(int number, CancellationToken cancellationToken)
    {
        var record = _changelists.Get(number);
        if (record == null) return Error(404, "not_found", "number", "变更列表不存在");
        if (Gitea.Session == null)
            return Error(409, "gitea_not_connected", "gitea", "搁置需要连接 Gitea，把内容存到分支 depotdesk/shelved/CL-n");
        try
        {
            var workspace = _store.Read(state => state.Workspace);
            var files = _changelists.ReadFiles(number);
            var message = BuildCommitMessage(record, files.Count, workspace.Root, "Depot-Shelved: true");
            var refName = "refs/heads/depotdesk/shelved/CL-" + number;
            var result = await Gitea.CommitFilesAsync(workspace.Repo, workspace.Branch, message, files, refName,
                cancellationToken);
            var updated = _changelists.Shelve(number, result.Sha);
            return Results.Ok(new { ok = true, changelist = updated, refName, sha = result.Sha });
        }
        catch (ChangelistException ex)
        {
            return ChangelistError(ex);
        }
        catch (GiteaException ex)
        {
            return GiteaError(ex);
        }
    }

    private async Task<IResult> ListTreeAsync(CancellationToken cancellationToken)
    {
        if (Gitea.Session == null)
            return Results.Ok(new { ok = true, connected = false, files = Array.Empty<GiteaTreeEntry>() });
        var workspace = _store.Read(state => state.Workspace);
        try
        {
            var state = _store.Read(s => s);
            var files = await GetTreeCachedAsync(workspace, state, cancellationToken);
            var counts = await HistoryCountsAsync(cancellationToken);
            /* 网盘每一行也带本地维度（docs/09 §3）：前端只按 state 渲染，不再自己猜。 */
            foreach (var file in files)
            {
                var maxRev = counts.TryGetValue(file.Path, out var remoteRev) && remoteRev > 0
                    ? remoteRev
                    : (state.Revisions.TryGetValue(file.Path, out var rev) && rev > 0 ? rev : 1);
                file.MaxRev = maxRev;
                state.Files.TryGetValue(file.Path, out var entry);
                var local = LocalScanner.Inspect(file.Path, entry);
                var rating = FileStatus.Evaluate(local.Exists, local.Exists && !local.ReadOnly,
                    local.Exists && local.Changed, entry?.RemoteSha, file.Sha,
                    local.Exists ? Math.Max(local.LocalRev, 0) : 0, maxRev);
                file.State = rating.State;
                file.LocalRev = local.Exists ? Math.Max(local.LocalRev, 0) : 0;
            }
            return Results.Ok(new { ok = true, connected = true, files });
        }
        catch (GiteaException ex)
        {
            return Error(502, "gitea_failed", "gitea", ex.Message);
        }
    }

    /// <summary>写操作后调用：下一次 tree/locals 重新向 Gitea 取最新 sha。</summary>
    private void InvalidateTreeCache()
    {
        _treeCache = null;
    }

    private async Task<IReadOnlyList<GiteaTreeEntry>> GetTreeCachedAsync(
        WorkspaceSettings workspace, StateFile state, CancellationToken cancellationToken)
    {
        if (_treeCache is { } cached && cached.Repo == workspace.Repo && cached.Branch == workspace.Branch &&
            (DateTime.UtcNow - cached.At).TotalSeconds < 3)
        {
            return cached.Files;
        }
        var files = await Gitea.GetTreeAsync(workspace.Repo, workspace.Branch, cancellationToken);
        /* 版本号上限来自该文件在 Gitea 的历史条数，而不是本地提交计数。 */
        var counts = await HistoryCountsAsync(cancellationToken);
        foreach (var file in files)
        {
            file.Rev = counts.TryGetValue(file.Path, out var rev) && rev > 0
                ? rev
                : (state.Revisions.TryGetValue(file.Path, out var localRev) && localRev > 0 ? localRev : 1);
        }
        _treeCache = (DateTime.UtcNow, workspace.Repo, workspace.Branch, files);
        return files;
    }

    /// <summary>每个文件在 Gitea 的提交次数（版本号上限）；连接不可用时返回空表，退回本地计数。</summary>
    private async Task<Dictionary<string, int>> HistoryCountsAsync(CancellationToken cancellationToken, bool force = false)
    {
        var empty = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase);
        if (Gitea.Session == null) return empty;
        var workspace = _store.Read(s => s.Workspace);
        var now = DateTime.UtcNow;
        if (!force && _historyCounts is { } cached && cached.Repo == workspace.Repo &&
            cached.Branch == workspace.Branch && now - cached.At < HistoryCountsTtl)
            return cached.Counts;
        var map = empty;
        try
        {
            map = await Gitea.GetCommitPathCountsAsync(workspace.Repo, workspace.Branch, 20, cancellationToken);
        }
        catch (GiteaException)
        {
            /* 连接抖动时 locals 仍要返回，版本号退回本地记录。 */
        }
        _historyCounts = (now, workspace.Repo, workspace.Branch, map);
        return map;
    }

    /// <summary>网盘最新 blob sha：状态机判断 remoteChanged 用；读不到时返回空表，退回版本号。</summary>
    private async Task<Dictionary<string, string>> RemoteShaMapAsync(CancellationToken cancellationToken)    {
        var map = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        if (Gitea.Session == null) return map;
        try
        {
            var state = _store.Read(s => s);
            var files = await GetTreeCachedAsync(state.Workspace, state, cancellationToken);
            foreach (var file in files)
            {
                if (!string.IsNullOrEmpty(file.Sha)) map[file.Path] = file.Sha;
            }
        }
        catch (GiteaException)
        {
            /* 连接抖动时 locals 仍要返回，只是状态退回版本号判断。 */
        }
        return map;
    }

    private async Task<IResult> ListLocalsAsync(CancellationToken cancellationToken)
    {
        var state = _store.Read(s => s);
        var remote = await RemoteShaMapAsync(cancellationToken);
        var counts = await HistoryCountsAsync(cancellationToken);
        var list = _store.Read(current => BuildLocals(current));
        foreach (var local in list)
        {
            var maxRev = counts.TryGetValue(local.Path, out var remoteRev) && remoteRev > 0
                ? remoteRev
                : (state.Revisions.TryGetValue(local.Path, out var rev) && rev > 0
                    ? rev
                    : Math.Max(1, local.MaxRev));
            remote.TryGetValue(local.Path, out var currentSha);
            state.Files.TryGetValue(local.Path, out var entry);
            local.MaxRev = maxRev;
            var rating = FileStatus.Evaluate(local.Exists, local.Exists && !local.ReadOnly,
                local.Exists && local.Changed, entry?.RemoteSha, currentSha, local.LocalRev, maxRev);
            local.State = rating.State;
            local.RemoteChanged = rating.RemoteChanged;
        }
        return Results.Ok(new { ok = true, files = list });
    }

    /// <summary>获取最新版（docs/09 §5）：远端 HEAD 覆盖本地；本地有改动时 409 拦截，覆盖前自动备份。</summary>
    private async Task<IResult> LatestFileAsync(LatestFileRequest request, CancellationToken cancellationToken)
    {
        if (Gitea.Session == null)
            return Error(409, "gitea_not_connected", "gitea", "获取最新版需要先连接 Gitea");
        try
        {
            var state = _store.Read(s => s);
            var repoPath = PathRules.NormalizeRelative(request.Path);
            var reference = state.Workspace.Branch;
            var target = PathRules.ResolveTarget(state.Workspace.Root, repoPath);
            state.Files.TryGetValue(repoPath, out var existing);
            if (File.Exists(target) && existing != null && !string.IsNullOrEmpty(existing.Sha256))
            {
                var unchanged = string.Equals(FileLanding.HashOf(target), existing.Sha256,
                    StringComparison.OrdinalIgnoreCase);
                if (!unchanged)
                    return Error(409, "local_changed", "path",
                        "本地文件已修改，请先还原只读或另存后再获取最新版");
            }

            var content = await Gitea.GetRawAsync(state.Workspace.Repo, repoPath, reference, cancellationToken);
            string? remoteSha = null;
            try
            {
                remoteSha = await Gitea.GetContentShaAsync(state.Workspace.Repo, repoPath, reference,
                    cancellationToken);
            }
            catch (GiteaException)
            {
                /* sha 读不到不影响覆盖，状态机退回版本号判断。 */
            }

            var landing = FileLanding.Land(state.Workspace.Root, repoPath, content, DownloadPolicy.Overwrite);
            if (landing.Skipped)
                return Error(409, "land_skipped", "path", "文件已存在且未覆盖");
            var counts = await HistoryCountsAsync(cancellationToken);
            var maxRev = counts.TryGetValue(repoPath, out var remoteRev) && remoteRev > 0
                ? remoteRev
                : (state.Revisions.TryGetValue(repoPath, out var rev) && rev > 0
                    ? rev
                    : Math.Max(1, existing?.MaxRev ?? 1));
            /* 指定了历史版本（#本地/最大 选择）时，本地版本就是该次提交的序号；上限仍是历史条数。 */
            var localRev = maxRev;
            var stamp = DateTimeOffset.Now.ToString("O");
            _store.Mutate(current =>
            {
                FileEntry entry;
                if (StateFile.TryGetFile(current.Files, repoPath, out var found)) entry = found;
                else
                {
                    entry = new FileEntry();
                    current.Files[repoPath] = entry;
                }
                entry.LocalRev = localRev;
                entry.MaxRev = maxRev;
                entry.Readonly = true;
                entry.LandedPath = landing.TargetPath;
                entry.Sha256 = landing.Sha256;
                entry.RemoteSha = remoteSha ?? "";
                entry.SourcePath = repoPath;
                entry.Size = landing.Size;
                entry.Placeholder = false;
                entry.LandedAt = stamp;
                return 0;
            });
            InvalidateTreeCache();
            return Results.Ok(new
            {
                ok = true,
                repoPath,
                target = landing.TargetPath,
                size = landing.Size,
                backup = landing.BackupPath
            });
        }
        catch (PathRuleException ex)
        {
            return Error(422, "invalid_path", "path", ex.Message);
        }
        catch (GiteaException ex)
        {
            return GiteaError(ex);
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            return Error(409, "write_failed", "path", "写入失败：" + ex.Message);
        }
    }

    private async Task<IResult> ListHistoryAsync(int? limit, CancellationToken cancellationToken)
    {
        if (Gitea.Session == null)
            return Results.Ok(new { ok = true, connected = false, commits = Array.Empty<GiteaCommitInfo>() });
        var workspace = _store.Read(state => state.Workspace);
        try
        {
            var commits = await Gitea.GetCommitsAsync(workspace.Repo, workspace.Branch, limit ?? 50, cancellationToken);
            return Results.Ok(new { ok = true, connected = true, commits });
        }
        catch (GiteaException ex)
        {
            return Error(502, "gitea_failed", "gitea", ex.Message);
        }
    }

    private async Task<IResult> ListTagsAsync(CancellationToken cancellationToken)
    {
        if (Gitea.Session == null)
            return Results.Ok(new { ok = true, connected = false, tags = Array.Empty<GiteaTagInfo>() });
        var workspace = _store.Read(state => state.Workspace);
        try
        {
            var tags = await Gitea.GetTagsAsync(workspace.Repo, 50, cancellationToken);
            return Results.Ok(new { ok = true, connected = true, tags });
        }
        catch (GiteaException ex)
        {
            return Error(502, "gitea_failed", "gitea", ex.Message);
        }
    }

    private async Task<IResult> ListReposAsync(CancellationToken cancellationToken)
    {
        if (Gitea.Session == null)
            return Error(409, "gitea_not_connected", "gitea", "读取仓库列表需要先连接 Gitea");
        try
        {
            var repos = await Gitea.ListReposAsync(50, cancellationToken);
            return Results.Ok(new { ok = true, connected = true, repos });
        }
        catch (GiteaException ex)
        {
            return GiteaError(ex);
        }
    }

    private async Task<IResult> RefreshLimitsAsync(CancellationToken cancellationToken)
    {
        if (Gitea.Session == null)
            return Results.Ok(new { ok = true, connected = false, limits = LimitsPayload() });
        var workspace = _store.Read(state => state.Workspace);
        try
        {
            await Gitea.GetLimitsAsync(workspace.Repo, cancellationToken);
            return Results.Ok(new { ok = true, connected = true, limits = LimitsPayload() });
        }
        catch (GiteaException ex)
        {
            return Results.Ok(new
            {
                ok = true,
                connected = true,
                limits = LimitsPayload(),
                error = ex.Message
            });
        }
    }

    private async Task<IResult> FileHistoryAsync(string? path, int? limit, CancellationToken cancellationToken)
    {
        if (Gitea.Session == null)
            return Results.Ok(new { ok = true, connected = false, commits = Array.Empty<GiteaCommitInfo>() });
        try
        {
            var repoPath = PathRules.NormalizeRelative(path);
            var workspace = _store.Read(state => state.Workspace);
            var commits = await Gitea.GetCommitsForPathAsync(workspace.Repo, workspace.Branch, repoPath,
                limit ?? 30, cancellationToken);
            return Results.Ok(new { ok = true, connected = true, path = repoPath, commits });
        }
        catch (PathRuleException ex)
        {
            return Error(422, "invalid_path", "path", ex.Message);
        }
        catch (GiteaException ex)
        {
            return GiteaError(ex);
        }
    }

    private async Task<IResult> DiffAsync(string? sha, CancellationToken cancellationToken)
    {
        if (Gitea.Session == null)
            return Error(409, "gitea_not_connected", "gitea", "查看差异需要先连接 Gitea");
        if (string.IsNullOrWhiteSpace(sha) || sha.Trim().Length < 7)
            return Error(422, "invalid_sha", "sha", "提交标识不合法");
        var workspace = _store.Read(state => state.Workspace);
        try
        {
            var diff = await Gitea.GetDiffAsync(workspace.Repo, sha.Trim(), 400_000, cancellationToken);
            return Results.Ok(new { ok = true, sha = diff.Sha, diff = diff.Text, truncated = diff.Truncated });
        }
        catch (GiteaException ex)
        {
            return GiteaError(ex);
        }
    }

    private async Task<IResult> DownloadTagAsync(DownloadTagRequest request, CancellationToken cancellationToken)
    {
        if (Gitea.Session == null)
            return Error(409, "gitea_not_connected", "gitea", "按标签下载需要先连接 Gitea");
        var name = (request.Name ?? "").Trim();
        if (name.Length == 0) return Error(422, "invalid_tag", "name", "标签名不能为空");
        var workspace = _store.Read(state => state.Workspace);
        try
        {
            var result = await TagDownloader.DownloadAsync(Gitea, workspace.Repo, name, workspace.Root,
                cancellationToken);
            var stamp = DateTimeOffset.Now.ToString("O");
            _store.Mutate(current =>
            {
                foreach (var file in result.Files.Where(file => !file.Skipped))
                {
                    StateFile.SetFile(current.Files, file.RepoPath, new FileEntry
                    {
                        LocalRev = 1,
                        MaxRev = 1,
                        Readonly = true,
                        LandedPath = file.TargetPath,
                        Sha256 = file.Sha256,
                        RemoteSha = file.Sha,
                        SourcePath = file.RepoPath,
                        Size = file.Size,
                        Placeholder = false,
                        LandedAt = stamp
                    });
                }
                return 0;
            });
            return Results.Ok(new
            {
                ok = true,
                tag = result.Tag,
                sha = result.Sha,
                total = result.Total,
                landed = result.Landed,
                skipped = result.Skipped,
                failed = result.Failed,
                bytes = result.Bytes,
                errors = result.Errors.Take(50).ToList()
            });
        }
        catch (GiteaException ex)
        {
            return GiteaError(ex);
        }
        catch (PathRuleException ex)
        {
            return Error(422, "invalid_path", "name", ex.Message);
        }
    }

    private async Task<IResult> DeleteRemoteAsync(DeleteRemoteRequest request, CancellationToken cancellationToken)
    {
        if (Gitea.Session == null)
            return Error(409, "gitea_not_connected", "gitea", "删除远端文件需要先连接 Gitea");
        string repoPath;
        try { repoPath = PathRules.NormalizeRelative(request.Path); }
        catch (PathRuleException ex) { return Error(422, "invalid_path", "path", ex.Message); }

        var message = string.IsNullOrWhiteSpace(request.Message)
            ? "删除 " + repoPath
            : request.Message.Trim();
        var workspace = _store.Read(state => state.Workspace);
        try
        {
            var result = await Gitea.DeleteFileAsync(workspace.Repo, workspace.Branch, repoPath, message,
                cancellationToken);
            _store.Mutate(current =>
            {
                current.Files.Remove(repoPath);
                return 0;
            });
            return Results.Ok(new { ok = true, path = repoPath, sha = result.Sha, htmlUrl = result.HtmlUrl });
        }
        catch (GiteaException ex)
        {
            return GiteaError(ex);
        }
    }

    private static string BuildCommitMessage(ChangelistRecord record, int fileCount, string root, string? extra)
    {
        var builder = new StringBuilder();
        builder.AppendLine(record.Description);
        builder.AppendLine();
        builder.AppendLine("Depot-Change: CL-" + record.Number);
        builder.AppendLine("Depot-Request: " + (string.IsNullOrWhiteSpace(record.Author) ? "depotdesk" : record.Author));
        builder.AppendLine("Depot-Workspace: " + root);
        builder.AppendLine("Depot-Machine: " + Environment.MachineName);
        builder.AppendLine("Depot-Files: " + fileCount);
        if (!string.IsNullOrEmpty(extra)) builder.AppendLine(extra);
        return builder.ToString().TrimEnd() + "\n";
    }

    private IResult GiteaError(GiteaException ex)
    {
        if (ex.Status == 413) return Error(413, "file_too_large", "files", ex.Message);
        return Error(ex.Status is >= 400 and < 600 ? ex.Status : 502, "gitea_failed", "gitea", ex.Message);
    }

    private IResult ChangelistError(ChangelistException ex)
    {
        var status = ex.Code switch
        {
            "not_found" or "file_not_found" => 404,
            "staging_missing" => 409,
            _ => 422
        };
        return Error(status, ex.Code, "changelist", ex.Message);
    }

    private IResult Error(int status, string error, string field, string message)
    {
        if (status >= 500)
            _errors.Append("error", "api", error + ": " + message, "status=" + status);
        return Results.Json(new { ok = false, error, field, message }, statusCode: status);
    }

    private async Task ServeIndexAsync(HttpContext context)
    {
        var path = System.IO.Path.Combine(Options.WebRoot, "index.html");
        if (!File.Exists(path))
        {
            context.Response.StatusCode = StatusCodes.Status404NotFound;
            await context.Response.WriteAsync("index.html missing");
            return;
        }
        var html = await File.ReadAllTextAsync(path, context.RequestAborted);
        var config = JsonSerializer.Serialize(new Dictionary<string, object?>
        {
            ["token"] = Token,
            ["base"] = "",
            ["mode"] = Options.Mode,
            ["driverVersion"] = Options.DriverVersion
        });
        var script = "<script>window.DEPOT_DESK=" + config + ";</script>";
        var head = "</head>";
        html = html.Contains(head, StringComparison.OrdinalIgnoreCase)
            ? html.Replace(head, script + head, StringComparison.OrdinalIgnoreCase)
            : script + html;
        context.Response.Headers.CacheControl = "no-store";
        context.Response.ContentType = "text/html; charset=utf-8";
        await context.Response.WriteAsync(html, context.RequestAborted);
    }

    private static byte[] PlaceholderContent(string source, string repoPath, string? note)
    {
        var text = "GiteaArchive · 测试版占位文件\r\n" +
                   "source: " + source + "\r\n" +
                   "repo_path: " + repoPath + "\r\n" +
                   "note: " + (note ?? "未连接 Gitea，写入的是占位内容") + "\r\n" +
                   "说明：正式版本会在这里写入 Gitea 上的真实文件内容。\r\n";
        return Encoding.UTF8.GetBytes(text);
    }

    public Task WaitForShutdownAsync() => _app.WaitForShutdownAsync();

    public async ValueTask DisposeAsync()
    {
        try { await _app.StopAsync(TimeSpan.FromSeconds(3)); } catch { }
        Gitea.Dispose();
        await _app.DisposeAsync();
    }

    public string LogFile => _fileLogger.FilePath;
}
