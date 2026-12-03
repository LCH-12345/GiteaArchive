using System.Text.Json;

namespace DepotDesk.Server;

/// <summary>一条运行期错误记录（写入 stateDir/errors.jsonl，供「报错日志」页排查）。</summary>
public sealed record ErrorLogEntry(
    string Time,
    string Level,
    string Source,
    string Message,
    string? Detail);

/// <summary>
/// 轻量错误日志：追加到 stateDir/errors.jsonl，最多保留最近 500 条；读取时按时间正序返回。
/// 前端 JS 错误、服务端未处理异常、Gitea 5xx/超时都会写到这里。
/// </summary>
public sealed class ErrorLogStore
{
    private const int MaxEntries = 500;
    private static readonly JsonSerializerOptions WriteOptions = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase
    };
    private static readonly JsonSerializerOptions ReadOptions = new()
    {
        PropertyNameCaseInsensitive = true
    };

    private readonly string _path;
    private readonly object _gate = new();

    public ErrorLogStore(string stateDir)
    {
        Directory.CreateDirectory(stateDir);
        _path = Path.Combine(stateDir, "errors.jsonl");
    }

    public string FilePath => _path;

    public void Append(string level, string source, string message, string? detail = null)
    {
        if (string.IsNullOrWhiteSpace(message)) return;
        var entry = new ErrorLogEntry(
            DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss"),
            string.IsNullOrWhiteSpace(level) ? "error" : level.Trim(),
            string.IsNullOrWhiteSpace(source) ? "app" : source.Trim(),
            Truncate(message, 2000),
            detail == null ? null : Truncate(detail, 8000));
        lock (_gate)
        {
            try
            {
                EnsureCapacity();
                File.AppendAllText(_path, JsonSerializer.Serialize(entry, WriteOptions) + Environment.NewLine);
            }
            catch
            {
                // 日志写失败不能影响主流程。
            }
        }
    }

    public IReadOnlyList<ErrorLogEntry> List(int limit = 200)
    {
        limit = Math.Clamp(limit, 1, MaxEntries);
        lock (_gate)
        {
            if (!File.Exists(_path)) return Array.Empty<ErrorLogEntry>();
            try
            {
                var entries = new List<ErrorLogEntry>();
                foreach (var line in File.ReadLines(_path))
                {
                    if (string.IsNullOrWhiteSpace(line)) continue;
                    try
                    {
                        var entry = JsonSerializer.Deserialize<ErrorLogEntry>(line, ReadOptions);
                        if (entry != null) entries.Add(entry);
                    }
                    catch (JsonException) { }
                }
                return entries.Count <= limit ? entries : entries.Skip(entries.Count - limit).ToList();
            }
            catch
            {
                return Array.Empty<ErrorLogEntry>();
            }
        }
    }

    public int Clear()
    {
        lock (_gate)
        {
            try
            {
                if (!File.Exists(_path)) return 0;
                var count = File.ReadLines(_path).Count(line => !string.IsNullOrWhiteSpace(line));
                File.Delete(_path);
                return count;
            }
            catch
            {
                return 0;
            }
        }
    }

    private void EnsureCapacity()
    {
        if (!File.Exists(_path)) return;
        if (new FileInfo(_path).Length < 1_500_000) return;
        var lines = File.ReadLines(_path).Where(line => !string.IsNullOrWhiteSpace(line)).ToList();
        if (lines.Count <= MaxEntries / 2) return;
        File.WriteAllLines(_path, lines.Skip(lines.Count - (MaxEntries / 2)));
    }

    private static string Truncate(string text, int max)
        => text.Length <= max ? text : text[..max] + "…";
}
