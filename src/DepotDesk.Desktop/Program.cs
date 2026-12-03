using System.Globalization;
using System.Runtime.InteropServices;
using DepotDesk.Server;
using Microsoft.Web.WebView2.Core;

namespace DepotDesk.Desktop;

internal static class Program
{
    [STAThread]
    private static int Main(string[] args)
    {
        var options = LaunchOptions.Parse(args);
        if (options.ShowHelp)
        {
            AttachConsoleIfNeeded();
            Console.WriteLine(LaunchOptions.Usage);
            return 0;
        }

        Application.SetHighDpiMode(HighDpiMode.PerMonitorV2);
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);

        try
        {
            return options.ServerOnly ? RunServerOnly(options) : RunWindow(options);
        }
        catch (Exception ex)
        {
            var message = "GiteaArchive 启动失败：" + Environment.NewLine + ex;
            if (options.ServerOnly)
            {
                AttachConsoleIfNeeded();
                Console.Error.WriteLine(message);
            }
            else
            {
                MessageBox.Show(message, "GiteaArchive", MessageBoxButtons.OK, MessageBoxIcon.Error);
            }
            return 1;
        }
    }

    private static int RunWindow(LaunchOptions options)
    {
        var stateDir = options.StateDir ?? DefaultStateDir();
        var webDir = options.WebDir ?? WebAssets.EnsureExtracted();
        var driver = DetectDriverVersion();

        var server = AppServer.StartAsync(new AppServerOptions
        {
            WebRoot = webDir,
            StateDir = stateDir,
            Port = options.Port,
            Mode = "desktop",
            DriverVersion = driver,
            RootOverride = options.Root
        }).GetAwaiter().GetResult();

        try
        {
            using var form = new MainForm(server);
            Application.Run(form);
            return 0;
        }
        finally
        {
            server.DisposeAsync().AsTask().GetAwaiter().GetResult();
        }
    }

    private static int RunServerOnly(LaunchOptions options)
    {
        AttachConsoleIfNeeded();
        var stateDir = options.StateDir ?? DefaultStateDir();
        var webDir = options.WebDir ?? WebAssets.EnsureExtracted();
        var server = AppServer.StartAsync(new AppServerOptions
        {
            WebRoot = webDir,
            StateDir = stateDir,
            Port = options.Port,
            Mode = "portable",
            DriverVersion = options.DriverVersion,
            RootOverride = options.Root
        }).GetAwaiter().GetResult();

        try
        {
            Console.WriteLine("DEPOTDESK_URL=" + server.Url);
            Console.WriteLine("DEPOTDESK_TOKEN=" + server.Token);
            Console.WriteLine("DEPOTDESK_STATE=" + stateDir);
            Console.Out.Flush();

            using var stop = new ManualResetEventSlim(false);
            Console.CancelKeyPress += (_, eventArgs) =>
            {
                eventArgs.Cancel = true;
                stop.Set();
            };
            stop.Wait();
            return 0;
        }
        finally
        {
            server.DisposeAsync().AsTask().GetAwaiter().GetResult();
        }
    }

    private static string? DetectDriverVersion()
    {
        try
        {
            return CoreWebView2Environment.GetAvailableBrowserVersionString();
        }
        catch
        {
            return null;
        }
    }

    private static string DefaultStateDir()
    {
        var roam = Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData);
        if (string.IsNullOrWhiteSpace(roam)) roam = WebAssets.LocalDir();
        var dir = Path.Combine(roam, "DepotDesk");
        Directory.CreateDirectory(dir);
        return dir;
    }

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool AttachConsole(uint dwProcessId);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool AllocConsole();

    private const uint AttachParentProcess = 0xFFFFFFFF;

    private static void AttachConsoleIfNeeded()
    {
        // 输出被重定向（测试/管道）时直接用父进程给的句柄，不要另开控制台。
        if (Console.IsOutputRedirected) return;
        try
        {
            if (!AttachConsole(AttachParentProcess)) AllocConsole();
        }
        catch
        {
            // 控制台不可用不影响窗口模式。
        }
    }
}

internal sealed class LaunchOptions
{
    public bool ServerOnly { get; private set; }
    public int Port { get; private set; }
    public string? WebDir { get; private set; }
    public string? StateDir { get; private set; }
    public string? Root { get; private set; }
    public string? DriverVersion { get; private set; }
    public bool ShowHelp { get; private set; }

    public const string Usage =
        "GiteaArchive 桌面版\r\n" +
        "用法：GiteaArchive.exe [选项]\r\n" +
        "  --server-only        只启动本地代理（不开窗口），供冒烟测试或浏览器调试\r\n" +
        "  --port <n>           指定端口，默认随机\r\n" +
        "  --web-dir <path>     使用指定前端目录（默认释放嵌入资源）\r\n" +
        "  --state-dir <path>   状态目录（默认 %APPDATA%\\DepotDesk）\r\n" +
        "  --root <path>        覆盖工作区根，例如 D:\\Work\r\n" +
        "  --driver-version <v> 自检里显示的 WebView2 版本\r\n" +
        "  --help               显示本帮助\r\n";

    public static LaunchOptions Parse(string[] args)
    {
        var parsed = new LaunchOptions();
        for (var i = 0; i < args.Length; i++)
        {
            var arg = args[i];
            var value = i + 1 < args.Length ? args[i + 1] : null;
            switch (arg.ToLowerInvariant())
            {
                case "--server-only":
                    parsed.ServerOnly = true;
                    break;
                case "--port":
                    if (value != null && int.TryParse(value, NumberStyles.Integer, CultureInfo.InvariantCulture, out var port) &&
                        port is >= 0 and <= 65535)
                    {
                        parsed.Port = port;
                        i++;
                    }
                    break;
                case "--web-dir":
                    parsed.WebDir = value;
                    if (value != null) i++;
                    break;
                case "--state-dir":
                    parsed.StateDir = value;
                    if (value != null) i++;
                    break;
                case "--root":
                    parsed.Root = value;
                    if (value != null) i++;
                    break;
                case "--driver-version":
                    parsed.DriverVersion = value;
                    if (value != null) i++;
                    break;
                case "--help":
                case "-h":
                case "/?":
                    parsed.ShowHelp = true;
                    break;
            }
        }
        return parsed;
    }
}
