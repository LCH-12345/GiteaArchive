using System.Text.Json;
using DepotDesk.Core;
using Xunit;

namespace DepotDesk.Tests;

public class StateStoreTests : IDisposable
{
    private readonly string _dir = Path.Combine(Path.GetTempPath(), "depotdesk-state", Guid.NewGuid().ToString("n"));

    public void Dispose()
    {
        try
        {
            if (Directory.Exists(_dir)) Directory.Delete(_dir, true);
        }
        catch
        {
            // 忽略临时目录清理失败。
        }
    }

    [Fact]
    public void FreshStore_ReturnsDefaults()
    {
        var store = new StateStore(_dir);
        var state = store.Load();
        Assert.Equal(1, state.Version);
        Assert.Equal("C:\\", state.Workspace.Root);
        Assert.Equal("studio/ui-kit", state.Workspace.Repo);
        Assert.Empty(state.Files);
    }

    [Fact]
    public void Mutate_PersistsAcrossInstances()
    {
        var first = new StateStore(_dir);
        first.Mutate(state =>
        {
            state.Workspace.Root = @"D:\Work\";
            state.Workspace.Repo = "team/app";
            StateFile.SetFile(state.Files, "src/a.cs", new FileEntry
            {
                LocalRev = 2,
                MaxRev = 5,
                LandedPath = @"D:\Work\src\a.cs",
                Sha256 = "abc"
            });
            return 0;
        });

        var second = new StateStore(_dir);
        var loaded = second.Load();
        Assert.Equal("D:\\Work\\", loaded.Workspace.Root);
        Assert.Equal("team/app", loaded.Workspace.Repo);
        Assert.True(StateFile.TryGetFile(loaded.Files, "SRC/A.CS", out var entry));
        Assert.Equal(2, entry.LocalRev);
        Assert.Equal(5, entry.MaxRev);
        Assert.Equal("abc", entry.Sha256);
    }

    [Fact]
    public void CorruptState_IsBackedUpAndDefaultsUsed()
    {
        Directory.CreateDirectory(_dir);
        var path = Path.Combine(_dir, "state.json");
        File.WriteAllText(path, "{ not json");

        var store = new StateStore(_dir);
        var state = store.Load();

        Assert.Equal("C:\\", state.Workspace.Root);
        Assert.NotEmpty(Directory.GetFiles(_dir, "state.json.broken-*"));
    }

    [Fact]
    public void Save_WritesReadableJson()
    {
        var store = new StateStore(_dir);
        store.Save(new StateFile());
        using var doc = JsonDocument.Parse(File.ReadAllText(store.FilePath));
        Assert.Equal(1, doc.RootElement.GetProperty("version").GetInt32());
        Assert.Equal("C:\\", doc.RootElement.GetProperty("workspace").GetProperty("root").GetString());
    }
}
