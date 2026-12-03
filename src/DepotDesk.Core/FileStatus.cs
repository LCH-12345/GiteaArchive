namespace DepotDesk.Core;

/// <summary>文件状态（docs/09-versioning.md §3）：网盘与本地共用同一套判定。</summary>
public static class FileStates
{
    public const string NotSynced = "notSynced";
    public const string Synced = "synced";
    public const string OutOfDate = "outOfDate";
    public const string Modified = "modified";
}

/// <summary>状态机结果：状态 + 判定依据，前端只按 state 渲染。</summary>
public readonly record struct FileStatusResult(
    string State,
    bool Exists,
    bool Writable,
    bool LocalChanged,
    bool RemoteChanged);

public static class FileStatus
{
    /// <summary>远端是否已变化：优先比对 blob sha，旧记录没有 remote_sha 时退回版本号。</summary>
    public static bool RemoteChangedOf(string? recordedRemoteSha, string? currentRemoteSha,
        int localRev, int maxRev)
    {
        if (string.IsNullOrWhiteSpace(recordedRemoteSha))
            return localRev < maxRev;
        if (string.IsNullOrWhiteSpace(currentRemoteSha))
            return true;
        return !string.Equals(recordedRemoteSha, currentRemoteSha, StringComparison.OrdinalIgnoreCase);
    }

    /// <summary>
    /// 判定顺序固定：不存在 → 可写或被改（统一“已改动”） → 远端有新版本 → 最新。
    /// v1.3.1 起不再区分“已签出”，签出与外部改写都算本地已改动，统一红点。
    /// </summary>
    public static FileStatusResult Evaluate(bool exists, bool writable, bool localChanged,
        string? recordedRemoteSha, string? currentRemoteSha, int localRev, int maxRev)
    {
        var remoteChanged = RemoteChangedOf(recordedRemoteSha, currentRemoteSha, localRev, maxRev);
        string state;
        if (!exists) state = FileStates.NotSynced;
        else if (writable || localChanged) state = FileStates.Modified;
        else if (remoteChanged) state = FileStates.OutOfDate;
        else state = FileStates.Synced;
        return new FileStatusResult(state, exists, writable, localChanged, remoteChanged);
    }
}
