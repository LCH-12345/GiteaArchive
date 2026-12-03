using System.Text;
using DepotDesk.Core;
using Xunit;

namespace DepotDesk.Tests;

public class ChangelistStoreTests
{
    private static (StateStore Store, ChangelistStore Changelists, string Dir) NewStore()
    {
        var dir = Path.Combine(Path.GetTempPath(), "depotdesk-cl-tests", Guid.NewGuid().ToString("n"));
        Directory.CreateDirectory(dir);
        var store = new StateStore(dir);
        return (store, new ChangelistStore(store, dir), dir);
    }

    private static ChangelistUploadFile File(string path, string text, string action = "add")
    {
        return new ChangelistUploadFile
        {
            Path = path,
            SourcePath = @"D:\src\" + path.Replace('/', '\\'),
            Action = action,
            Content = Encoding.UTF8.GetBytes(text)
        };
    }

    [Fact]
    public void Create_StagesFilesAndNumbersFromSyncedCl()
    {
        var (store, changelists, _) = NewStore();
        store.Mutate(state => state.Workspace.SyncedCl = 7);

        var record = changelists.Create("修复登录超时", "luochenhao", new[]
        {
            File("pages/index.html", "<html>v1</html>"),
            File("src/app.css", "body{}")
        });

        Assert.Equal(8, record.Number);
        Assert.Equal("pending", record.Status);
        Assert.Equal(7, record.BaseCl);
        Assert.Equal("luochenhao", record.Author);
        Assert.Equal(2, record.Files.Count);
        var file = record.Files.Single(f => f.Path == "pages/index.html");
        Assert.Equal(Encoding.UTF8.GetByteCount("<html>v1</html>"), file.Size);
        Assert.Equal(64, file.Sha256.Length);
        Assert.True(System.IO.File.Exists(Path.Combine(changelists.StagingRoot, file.StagedPath)));

        var reloaded = new ChangelistStore(store, Path.GetDirectoryName(changelists.StagingRoot)!);
        Assert.Single(reloaded.List());
        Assert.Equal("修复登录超时", reloaded.Get(8)!.Description);
    }

    [Fact]
    public void Create_RejectsDescriptionWithWhitespace()
    {
        var (_, changelists, _) = NewStore();
        var ex = Assert.Throws<ChangelistException>(() =>
            changelists.Create("两个 词", "u", new[] { File("src/a.txt", "x") }));
        Assert.Equal("invalid_description", ex.Code);
    }

    [Fact]
    public void Create_RequiresFilesAndRejectsDuplicates()
    {
        var (_, changelists, _) = NewStore();
        Assert.Equal("no_files",
            Assert.Throws<ChangelistException>(() => changelists.Create("说明", "u", Array.Empty<ChangelistUploadFile>())).Code);

        var ex = Assert.Throws<ChangelistException>(() => changelists.Create("说明", "u", new[]
        {
            File("A/B.txt", "1"), File("a/b.txt", "2")
        }));
        Assert.Equal("duplicate_path", ex.Code);
    }

    [Fact]
    public void Create_EnforcesPerFileLimit()
    {
        var (_, changelists, _) = NewStore();
        var ex = Assert.Throws<ChangelistException>(() =>
            changelists.Create("说明", "u", new[] { File("src/big.bin", new string('x', 64)) }, maxFileBytes: 8));
        Assert.Equal("file_too_large", ex.Code);
    }

    [Fact]
    public void Create_RejectsFileExactlyAtLimit_BecauseLimitIsStrictlyLessThan()
    {
        var (_, changelists, _) = NewStore();
        var ex = Assert.Throws<ChangelistException>(() =>
            changelists.Create("说明", "u", new[] { File("src/edge.bin", new string('x', 8)) }, maxFileBytes: 8));
        Assert.Equal("file_too_large", ex.Code);
    }

    [Fact]
    public void UpdateDescription_RemoveFile_AndReadFiles()
    {
        var (_, changelists, _) = NewStore();
        var record = changelists.Create("旧说明", "u", new[]
        {
            File("src/a.txt", "alpha"), File("src/b.txt", "beta")
        });

        changelists.UpdateDescription(record.Number, "新说明");
        changelists.RemoveFile(record.Number, "src/a.txt");

        var current = changelists.Get(record.Number)!;
        Assert.Equal("新说明", current.Description);
        Assert.Single(current.Files);
        var files = changelists.ReadFiles(record.Number);
        Assert.Single(files);
        Assert.Equal("beta", Encoding.UTF8.GetString(files[0].Content));
        Assert.False(System.IO.File.Exists(
            Path.Combine(changelists.StagingRoot, "CL-" + record.Number, "src", "a.txt")));
    }

    [Fact]
    public void Shelve_Unshelve_And_MarkSubmitted()
    {
        var (store, changelists, _) = NewStore();
        var record = changelists.Create("说明", "u", new[] { File("src/a.txt", "alpha") });

        var shelved = changelists.Shelve(record.Number, "abc123");
        Assert.Equal("shelved", shelved.Status);
        Assert.Equal("abc123", shelved.Sha);
        Assert.NotNull(shelved.ShelvedAt);

        var pending = changelists.Unshelve(record.Number);
        Assert.Equal("pending", pending.Status);
        Assert.Null(pending.ShelvedAt);

        changelists.MarkSubmitted(record.Number, "def456");
        Assert.Empty(changelists.List());
        Assert.Equal(record.Number, store.Read(state => state.Workspace.SyncedCl));
        Assert.False(Directory.Exists(Path.Combine(changelists.StagingRoot, "CL-" + record.Number)));
    }

    [Fact]
    public void Delete_RemovesRecordAndStaging()
    {
        var (_, changelists, _) = NewStore();
        var record = changelists.Create("说明", "u", new[] { File("src/a.txt", "alpha") });
        changelists.Delete(record.Number);
        Assert.Null(changelists.Get(record.Number));
        Assert.False(Directory.Exists(Path.Combine(changelists.StagingRoot, "CL-" + record.Number)));
    }

    [Fact]
    public void ReadFiles_ReportsMissingStaging()
    {
        var (_, changelists, _) = NewStore();
        var record = changelists.Create("说明", "u", new[] { File("src/a.txt", "alpha") });
        System.IO.File.Delete(Path.Combine(changelists.StagingRoot, "CL-" + record.Number, "src", "a.txt"));
        var ex = Assert.Throws<ChangelistException>(() => changelists.ReadFiles(record.Number));
        Assert.Equal("staging_missing", ex.Code);
    }

    [Fact]
    public void Create_RejectsRepositoryRootFile_ButAllowsDelete()
    {
        var (_, changelists, _) = NewStore();
        var ex = Assert.Throws<ChangelistException>(() =>
            changelists.Create("说明", "u", new[] { File("note.md", "x") }));
        Assert.Equal("root_file_forbidden", ex.Code);
        Assert.Contains("子文件夹", ex.Message, StringComparison.Ordinal);

        var record = changelists.Create("删除根文件", "u", new[]
        {
            new ChangelistUploadFile { Path = "note.md", Action = "delete" }
        });
        var file = Assert.Single(record.Files);
        Assert.Equal("delete", file.Action);
        Assert.Equal(0, file.Size);
        Assert.Equal(string.Empty, file.Sha256);
        Assert.Empty(changelists.ReadFiles(record.Number)[0].Content);
    }
}
