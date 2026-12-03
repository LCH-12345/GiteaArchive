using System.Text.Json;
using System.Text.Json.Serialization;

namespace DepotDesk.Core;

public sealed class SelfCheckEntry
{
    public bool Ok { get; set; }
    public string Name { get; set; } = "";
    public string Detail { get; set; } = "";
}

public sealed class SelfCheckReport
{
    public bool Ok { get; set; }
    public string CheckedAt { get; set; } = "";
    public SelfCheckEntry Driver { get; set; } = new();
    public SelfCheckEntry Agent { get; set; } = new();
    public SelfCheckEntry Root { get; set; } = new();
}

/// <summary>U11：桌面壳启动自检（浏览器驱动 + 本地代理 + 工作区根可写），结果写 .depotdesk/selfcheck.json。</summary>
public static class SelfCheckRunner
{
    public static SelfCheckReport Run(string stateDir, string root, string? driverVersion, string serverUrl)
    {
        var report = new SelfCheckReport
        {
            CheckedAt = DateTimeOffset.Now.ToString("O"),
            Driver = new SelfCheckEntry
            {
                Ok = !string.IsNullOrWhiteSpace(driverVersion),
                Name = string.IsNullOrWhiteSpace(driverVersion) ? "WebView2" : driverVersion!,
                Detail = string.IsNullOrWhiteSpace(driverVersion) ? "未检测到 WebView2 Runtime" : "WebView2 Runtime 可用"
            },
            Agent = new SelfCheckEntry
            {
                Ok = !string.IsNullOrWhiteSpace(serverUrl),
                Name = "localhost",
                Detail = serverUrl
            }
        };

        try
        {
            var directory = Path.Combine(root, ".depotdesk");
            Directory.CreateDirectory(directory);
            var probe = Path.Combine(directory, ".write-probe-" + Guid.NewGuid().ToString("n"));
            File.WriteAllText(probe, "ok");
            File.Delete(probe);
            report.Root = new SelfCheckEntry { Ok = true, Name = root, Detail = "可写" };
        }
        catch (Exception ex)
        {
            report.Root = new SelfCheckEntry { Ok = false, Name = root, Detail = ex.GetType().Name };
        }

        report.Ok = report.Driver.Ok && report.Agent.Ok;
        Write(report, stateDir);
        Write(report, Path.Combine(root, ".depotdesk"));
        return report;
    }

    private static void Write(SelfCheckReport report, string directory)
    {
        try
        {
            Directory.CreateDirectory(directory);
            var options = new JsonSerializerOptions
            {
                WriteIndented = true,
                Encoder = System.Text.Encodings.Web.JavaScriptEncoder.UnsafeRelaxedJsonEscaping
            };
            File.WriteAllText(Path.Combine(directory, "selfcheck.json"), JsonSerializer.Serialize(report, options));
        }
        catch
        {
            // 自检结果写不进工作区不影响使用（例如根目录没有权限）。
        }
    }
}
