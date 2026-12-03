using System.Text.Json;

namespace DepotDesk.Core;

/// <summary>state.json 的读写；写入走临时文件 + 原子替换，进程内串行化。</summary>
public sealed class StateStore
{
    private static readonly JsonSerializerOptions JsonOptions = new()
    {
        WriteIndented = true,
        PropertyNameCaseInsensitive = true,
        Encoder = System.Text.Encodings.Web.JavaScriptEncoder.UnsafeRelaxedJsonEscaping
    };

    private readonly object _gate = new();
    private readonly string _directory;
    private readonly string _path;

    public StateStore(string directory)
    {
        if (string.IsNullOrWhiteSpace(directory)) throw new ArgumentException("状态目录不能为空", nameof(directory));
        _directory = directory;
        Directory.CreateDirectory(directory);
        _path = Path.Combine(directory, "state.json");
    }

    public string FilePath => _path;

    public string DirectoryPath => _directory;

    public StateFile Load()
    {
        lock (_gate) return LoadUnlocked();
    }

    public void Save(StateFile state)
    {
        lock (_gate) SaveUnlocked(state);
    }

    /// <summary>读取 → 修改 → 落盘（一次请求内原子）。</summary>
    public T Mutate<T>(Func<StateFile, T> mutate)
    {
        lock (_gate)
        {
            var state = LoadUnlocked();
            var result = mutate(state);
            SaveUnlocked(state);
            return result;
        }
    }

    public T Read<T>(Func<StateFile, T> read)
    {
        lock (_gate) return read(LoadUnlocked());
    }

    private StateFile LoadUnlocked()
    {
        if (!File.Exists(_path)) return new StateFile();
        try
        {
            var json = File.ReadAllText(_path);
            var state = JsonSerializer.Deserialize<StateFile>(json, JsonOptions);
            if (state == null) return new StateFile();
            state.Workspace ??= new WorkspaceSettings();
            state.Files ??= new Dictionary<string, FileEntry>(StringComparer.OrdinalIgnoreCase);
            return state;
        }
        catch (JsonException)
        {
            // 状态文件损坏时不阻塞使用，退回默认并保留损坏副本。
            var backup = _path + ".broken-" + DateTime.Now.ToString("yyyyMMddHHmmss");
            try { File.Copy(_path, backup, true); } catch { }
            return new StateFile();
        }
    }

    private void SaveUnlocked(StateFile state)
    {
        state.Version = 1;
        var json = JsonSerializer.Serialize(state, JsonOptions);
        var temp = Path.Combine(_directory, "state.json." + Guid.NewGuid().ToString("n") + ".tmp");
        using (var stream = new FileStream(temp, FileMode.CreateNew, FileAccess.Write, FileShare.None))
        using (var writer = new StreamWriter(stream))
        {
            writer.Write(json);
            writer.Flush();
            stream.Flush(true);
        }
        File.Move(temp, _path, true);
    }
}
