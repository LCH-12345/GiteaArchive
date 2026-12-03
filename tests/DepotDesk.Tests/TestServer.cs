using DepotDesk.Server;

namespace DepotDesk.Tests;

/// <summary>每个测试一个临时工作区 + 真实 Kestrel 端口，释放时清掉。</summary>
internal sealed class TestServer : IAsyncDisposable
{
    private readonly string _sandbox;

    private TestServer(AppServer server, string sandbox)
    {
        Server = server;
        _sandbox = sandbox;
        Workspace = Path.Combine(sandbox, "workspace");
        StateDir = Path.Combine(sandbox, "state");
    }

    public AppServer Server { get; }
    public string Workspace { get; }
    public string StateDir { get; }

    public static async Task<TestServer> StartAsync(string? root = null)
    {
        var sandbox = Path.Combine(Path.GetTempPath(), "depotdesk-tests", Guid.NewGuid().ToString("n"));
        var workspace = Path.Combine(sandbox, "workspace");
        var state = Path.Combine(sandbox, "state");
        Directory.CreateDirectory(workspace);
        var server = await AppServer.StartAsync(new AppServerOptions
        {
            WebRoot = Path.Combine(AppContext.BaseDirectory, "web"),
            StateDir = state,
            RootOverride = root ?? workspace,
            Mode = "test",
            DriverVersion = "test-1.0"
        });
        return new TestServer(server, sandbox);
    }

    public HttpClient Client(bool withToken = true)
    {
        var client = new HttpClient { BaseAddress = new Uri(Server.Url) };
        if (withToken) client.DefaultRequestHeaders.Add("X-Depot-Token", Server.Token);
        return client;
    }

    public async ValueTask DisposeAsync()
    {
        await Server.DisposeAsync();
        try
        {
            if (Directory.Exists(_sandbox))
            {
                foreach (var file in Directory.GetFiles(_sandbox, "*", SearchOption.AllDirectories))
                {
                    try { File.SetAttributes(file, FileAttributes.Normal); } catch { }
                }
                Directory.Delete(_sandbox, true);
            }
        }
        catch
        {
            // 日志文件偶发占用，清不掉不影响结论。
        }
    }
}
