using System.Text;

namespace DepotDesk.Server;

/// <summary>不依赖第三方包的最小文件日志：桌面壳是 WinExe，没有控制台，排错只能看 state 目录。</summary>
public sealed class FileLoggerProvider : ILoggerProvider
{
    private readonly object _gate = new();
    private readonly string _path;

    public FileLoggerProvider(string directory, string fileName = "depotdesk.log")
    {
        Directory.CreateDirectory(directory);
        _path = Path.Combine(directory, fileName);
    }

    public string FilePath => _path;

    public ILogger CreateLogger(string categoryName) => new FileLogger(this, categoryName);

    public void Dispose() { }

    private void Append(string line)
    {
        lock (_gate)
        {
            try
            {
                File.AppendAllText(_path, line + Environment.NewLine, Encoding.UTF8);
            }
            catch
            {
                // 日志失败不影响主流程。
            }
        }
    }

    private sealed class FileLogger : ILogger
    {
        private readonly FileLoggerProvider _provider;
        private readonly string _category;

        public FileLogger(FileLoggerProvider provider, string category)
        {
            _provider = provider;
            _category = category;
        }

        public IDisposable? BeginScope<TState>(TState state) where TState : notnull => null;

        public bool IsEnabled(LogLevel logLevel) => logLevel >= LogLevel.Information;

        public void Log<TState>(LogLevel logLevel, EventId eventId, TState state, Exception? exception,
            Func<TState, Exception?, string> formatter)
        {
            if (!IsEnabled(logLevel)) return;
            _provider.Append(DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss.fff") + " [" + logLevel + "] " +
                             _category + " " + formatter(state, exception) +
                             (exception == null ? "" : Environment.NewLine + exception));
        }
    }
}
