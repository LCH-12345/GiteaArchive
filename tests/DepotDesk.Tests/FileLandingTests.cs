using System.Security.Cryptography;
using System.Text;
using DepotDesk.Core;
using Xunit;

namespace DepotDesk.Tests;

public class FileLandingTests : IDisposable
{
    private readonly string _root = Path.Combine(Path.GetTempPath(), "depotdesk-land", Guid.NewGuid().ToString("n"));

    public FileLandingTests()
    {
        Directory.CreateDirectory(_root);
    }

    public void Dispose()
    {
        try
        {
            foreach (var file in Directory.GetFiles(_root, "*", SearchOption.AllDirectories))
                File.SetAttributes(file, FileAttributes.Normal);
            if (Directory.Exists(_root)) Directory.Delete(_root, true);
        }
        catch
        {
            // 忽略清理失败。
        }
    }

    [Fact]
    public void Land_WritesContentReadonlyAndHash()
    {
        var content = Encoding.UTF8.GetBytes("hello depot desk");
        var result = FileLanding.Land(_root, "docs/readme.txt", content, DownloadPolicy.Overwrite);

        Assert.False(result.Skipped);
        Assert.True(File.Exists(result.TargetPath));
        Assert.True((File.GetAttributes(result.TargetPath) & FileAttributes.ReadOnly) != 0);
        Assert.Equal(content.Length, result.Size);
        Assert.Equal(Convert.ToHexString(SHA256.HashData(content)).ToLowerInvariant(), result.Sha256);
        Assert.Null(result.BackupPath);
        Assert.Equal("hello depot desk", File.ReadAllText(result.TargetPath));
    }

    [Fact]
    public void Overwrite_BacksUpExistingFile()
    {
        FileLanding.Land(_root, "a/b.txt", Encoding.UTF8.GetBytes("v1"), DownloadPolicy.Overwrite);
        var second = FileLanding.Land(_root, "a/b.txt", Encoding.UTF8.GetBytes("v2"), DownloadPolicy.Overwrite);

        Assert.NotNull(second.BackupPath);
        Assert.True(File.Exists(second.BackupPath));
        Assert.False((File.GetAttributes(second.TargetPath) & FileAttributes.ReadOnly) == 0);
        Assert.Equal("v2", File.ReadAllText(second.TargetPath));
        Assert.Equal("v1", File.ReadAllText(second.BackupPath!));
    }

    [Fact]
    public void Skip_LeavesExistingFileUntouched()
    {
        FileLanding.Land(_root, "a/b.txt", Encoding.UTF8.GetBytes("first"), DownloadPolicy.Overwrite);
        var result = FileLanding.Land(_root, "a/b.txt", Encoding.UTF8.GetBytes("second"), DownloadPolicy.Skip);

        Assert.True(result.Skipped);
        Assert.Equal("first", File.ReadAllText(result.TargetPath));
    }

    [Fact]
    public void Rename_CreatesNumberedCopy()
    {
        FileLanding.Land(_root, "a/b.txt", Encoding.UTF8.GetBytes("first"), DownloadPolicy.Overwrite);
        var result = FileLanding.Land(_root, "a/b.txt", Encoding.UTF8.GetBytes("second"), DownloadPolicy.Rename);

        Assert.False(result.Skipped);
        Assert.EndsWith("b (1).txt", result.TargetPath);
        Assert.True(File.Exists(result.TargetPath));
        Assert.Equal("first", File.ReadAllText(Path.Combine(_root, "a", "b.txt")));
    }

    [Fact]
    public void SetReadOnly_TogglesAttribute()
    {
        FileLanding.Land(_root, "x.txt", Encoding.UTF8.GetBytes("x"), DownloadPolicy.Overwrite);
        var path = Path.Combine(_root, "x.txt");

        Assert.True(FileLanding.SetReadOnly(path, false));
        Assert.False((File.GetAttributes(path) & FileAttributes.ReadOnly) != 0);

        Assert.True(FileLanding.SetReadOnly(path, true));
        Assert.True((File.GetAttributes(path) & FileAttributes.ReadOnly) != 0);
    }

    [Theory]
    [InlineData("skip", DownloadPolicy.Skip)]
    [InlineData("rename", DownloadPolicy.Rename)]
    [InlineData("Overwrite", DownloadPolicy.Overwrite)]
    [InlineData("ask", DownloadPolicy.Ask)]
    [InlineData("", DownloadPolicy.Ask)]
    [InlineData(null, DownloadPolicy.Ask)]
    public void ParsePolicy_DefaultsToAsk(string? raw, DownloadPolicy expected)
    {
        Assert.Equal(expected, FileLanding.ParsePolicy(raw));
    }

    [Theory]
    [InlineData("../escape.txt")]
    [InlineData("a/../../escape.txt")]
    public void Land_RejectsEscapingPath(string repoPath)
    {
        Assert.Throws<PathRuleException>(() =>
            FileLanding.Land(_root, repoPath, Encoding.UTF8.GetBytes("bad"), DownloadPolicy.Overwrite));
    }
}
