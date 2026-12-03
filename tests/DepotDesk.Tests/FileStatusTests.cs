using DepotDesk.Core;
using Xunit;

namespace DepotDesk.Tests;

/// <summary>
/// docs/09 状态机：只根据 exists / writable / 本地改动 / remote_sha / 版本号判定，
/// 顺序固定为 notSynced → modified（可写或被改） → outOfDate → synced。
/// </summary>
public class FileStatusTests
{
    [Theory]
    [InlineData(false, true, false, null, null, 0, 3, FileStates.NotSynced)]
    [InlineData(true, true, false, "a", "a", 1, 1, FileStates.Modified)]
    [InlineData(true, true, true, "a", "b", 1, 2, FileStates.Modified)]
    [InlineData(true, false, true, "a", "a", 1, 1, FileStates.Modified)]
    [InlineData(true, false, false, "a", "b", 1, 1, FileStates.OutOfDate)]
    [InlineData(true, false, false, null, null, 2, 3, FileStates.OutOfDate)]
    [InlineData(true, false, false, "", "", 3, 3, FileStates.Synced)]
    [InlineData(true, false, false, "a", "a", 1, 2, FileStates.Synced)]
    public void Evaluate_FollowsDocumentedOrder(
        bool exists,
        bool writable,
        bool localChanged,
        string? recordedRemoteSha,
        string? currentRemoteSha,
        int localRev,
        int maxRev,
        string expected)
    {
        var result = FileStatus.Evaluate(exists, writable, localChanged, recordedRemoteSha,
            currentRemoteSha, localRev, maxRev);

        Assert.Equal(expected, result.State);
        Assert.Equal(exists, result.Exists);
        Assert.Equal(writable, result.Writable);
        Assert.Equal(localChanged, result.LocalChanged);
    }

    [Fact]
    public void RemoteChangedOf_UsesShaFirst_ThenFallsBackToRevision()
    {
        /* 两边都有 sha：只比 sha，版本号不同也不一定 outOfDate。 */
        Assert.True(FileStatus.RemoteChangedOf("a", "b", 3, 3));
        Assert.False(FileStatus.RemoteChangedOf("a", "a", 1, 2));

        /* 旧记录没有 remote_sha 或远端 sha 读不到：退回版本号判断。 */
        Assert.True(FileStatus.RemoteChangedOf(null, "b", 2, 3));
        Assert.False(FileStatus.RemoteChangedOf(null, "b", 3, 3));
        Assert.True(FileStatus.RemoteChangedOf("a", null, 2, 3));
        Assert.False(FileStatus.RemoteChangedOf("", "", 3, 3));
    }
}
