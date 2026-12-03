using System.Security.Cryptography;

namespace DepotDesk.Core;

/// <summary>
/// 变更列表仓库：上传的源文件先暂存到 stateDir/staging/CL-&lt;n&gt;/，元数据写进 state.json。
/// 提交/搁置只改状态，真正动远端由 AppServer + GiteaClient 完成。
/// </summary>
public sealed class ChangelistStore
{
    public const long DefaultMaxFileBytes = 50L * 1024 * 1024;

    private readonly StateStore _store;
    private readonly string _stagingRoot;

    public ChangelistStore(StateStore store, string stateDir)
    {
        _store = store ?? throw new ArgumentNullException(nameof(store));
        if (string.IsNullOrWhiteSpace(stateDir)) throw new ArgumentException("状态目录不能为空", nameof(stateDir));
        _stagingRoot = Path.Combine(stateDir, "staging");
        Directory.CreateDirectory(_stagingRoot);
    }

    public string StagingRoot => _stagingRoot;

    public IReadOnlyList<ChangelistRecord> List()
    {
        return _store.Read(state => state.Changelists
            .OrderByDescending(c => c.Number)
            .ToList());
    }

    public ChangelistRecord? Get(int number)
    {
        return _store.Read(state => state.Changelists.FirstOrDefault(c => c.Number == number));
    }

    public ChangelistRecord Create(string? description, string? author, IReadOnlyList<ChangelistUploadFile> files,
        long maxFileBytes = DefaultMaxFileBytes)
    {
        var error = DescriptionRules.Validate(description);
        if (error != null) throw new ChangelistException(error, "invalid_description");
        if (files == null || files.Count == 0) throw new ChangelistException("至少需要一个文件", "no_files");

        var normalized = new List<(string Path, string Source, string Action, byte[] Content)>();
        var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (var file in files)
        {
            var repoPath = PathRules.NormalizeRelative(file.Path);
            if (!seen.Add(repoPath)) throw new ChangelistException("重复的仓库路径：" + repoPath, "duplicate_path");
            /* 单文件必须严格小于上限（50 MB 整不允许），避免“刚好等于”绕过。 */
        if (file.Content.Length >= maxFileBytes)
                throw new ChangelistException("文件超过单文件上限：" + repoPath, "file_too_large");
            var action = (file.Action ?? "").Trim().ToLowerInvariant();
            if (action != "add" && action != "modify" && action != "delete") action = "add";
            /* 根目录文件落盘时会直接写到工作区根（可能正好是 C:\），禁止单独上传。 */
            if (action != "delete" && !repoPath.Contains('/'))
                throw new ChangelistException("根目录文件不能单独上传，请放入子文件夹：" + repoPath, "root_file_forbidden");
            normalized.Add((repoPath, (file.SourcePath ?? "").Trim(), action, file.Content));
        }

        var record = _store.Mutate(state =>
        {
            var next = state.Workspace.SyncedCl;
            foreach (var cl in state.Changelists) next = Math.Max(next, cl.Number);
            next++;

            var record = new ChangelistRecord
            {
                Number = next,
                Description = (description ?? "").Trim(),
                Status = "pending",
                Author = string.IsNullOrWhiteSpace(author) ? "depotdesk" : author.Trim(),
                BaseCl = state.Workspace.SyncedCl,
                CreatedAt = Stamp(),
                UpdatedAt = Stamp()
            };

            foreach (var (path, source, action, content) in normalized)
            {
                if (action == "delete")
                {
                    /* 删除只记路径，提交时由 GiteaClient 现取远端指纹。 */
                    record.Files.Add(new ChangelistFile
                    {
                        Path = path,
                        SourcePath = source,
                        Action = action,
                        Size = 0,
                        Sha256 = "",
                        StagedPath = ""
                    });
                    continue;
                }
                var stagedRel = Path.Combine("CL-" + next, path.Replace('/', Path.DirectorySeparatorChar));
                var stagedAbs = Path.Combine(_stagingRoot, stagedRel);
                Directory.CreateDirectory(Path.GetDirectoryName(stagedAbs)!);
                File.WriteAllBytes(stagedAbs, content);
                record.Files.Add(new ChangelistFile
                {
                    Path = path,
                    SourcePath = source,
                    Action = action,
                    Size = content.LongLength,
                    Sha256 = Hex(SHA256.HashData(content)),
                    StagedPath = stagedRel
                });
            }

            state.Changelists.Add(record);
            return record;
        });

        return record;
    }

    public ChangelistRecord UpdateDescription(int number, string? description)
    {
        var error = DescriptionRules.Validate(description);
        if (error != null) throw new ChangelistException(error, "invalid_description");
        return _store.Mutate(state =>
        {
            var record = state.Changelists.FirstOrDefault(c => c.Number == number)
                         ?? throw new ChangelistException("变更列表不存在", "not_found");
            record.Description = (description ?? "").Trim();
            record.UpdatedAt = Stamp();
            return record;
        });
    }

    public ChangelistRecord RemoveFile(int number, string repoPath)
    {
        var target = PathRules.NormalizeRelative(repoPath);
        return _store.Mutate(state =>
        {
            var record = state.Changelists.FirstOrDefault(c => c.Number == number)
                         ?? throw new ChangelistException("变更列表不存在", "not_found");
            var file = record.Files.FirstOrDefault(f => string.Equals(f.Path, target, StringComparison.OrdinalIgnoreCase))
                       ?? throw new ChangelistException("文件不在变更列表里", "file_not_found");
            record.Files.Remove(file);
            record.UpdatedAt = Stamp();
            DeleteStaged(file);
            return record;
        });
    }

    public ChangelistRecord Shelve(int number, string? sha = null)
    {
        return _store.Mutate(state =>
        {
            var record = state.Changelists.FirstOrDefault(c => c.Number == number)
                         ?? throw new ChangelistException("变更列表不存在", "not_found");
            record.Status = "shelved";
            record.ShelvedAt = Stamp();
            record.UpdatedAt = Stamp();
            if (!string.IsNullOrWhiteSpace(sha)) record.Sha = sha;
            return record;
        });
    }

    public ChangelistRecord Unshelve(int number)
    {
        return _store.Mutate(state =>
        {
            var record = state.Changelists.FirstOrDefault(c => c.Number == number)
                         ?? throw new ChangelistException("变更列表不存在", "not_found");
            record.Status = "pending";
            record.ShelvedAt = null;
            record.UpdatedAt = Stamp();
            return record;
        });
    }

    public void Delete(int number)
    {
        _store.Mutate(state =>
        {
            var record = state.Changelists.FirstOrDefault(c => c.Number == number);
            if (record == null) return 0;
            state.Changelists.Remove(record);
            return 0;
        });
        var dir = Path.Combine(_stagingRoot, "CL-" + number);
        try { if (Directory.Exists(dir)) Directory.Delete(dir, true); } catch { }
    }

    /// <summary>提交成功后：删记录、清暂存、推进已同步 CL。</summary>
    public void MarkSubmitted(int number, string sha)
    {
        _store.Mutate(state =>
        {
            var record = state.Changelists.FirstOrDefault(c => c.Number == number);
            if (record != null) state.Changelists.Remove(record);
            state.Workspace.SyncedCl = Math.Max(state.Workspace.SyncedCl, number);
            return sha;
        });
        var dir = Path.Combine(_stagingRoot, "CL-" + number);
        try { if (Directory.Exists(dir)) Directory.Delete(dir, true); } catch { }
    }

    /// <summary>读取某个变更列表暂存的文件内容（提交/搁置用）。</summary>
    public List<ChangelistUploadFile> ReadFiles(int number)
    {
        var record = Get(number) ?? throw new ChangelistException("变更列表不存在", "not_found");
        var list = new List<ChangelistUploadFile>();
        foreach (var file in record.Files)
        {
            if (string.Equals(file.Action, "delete", StringComparison.OrdinalIgnoreCase))
            {
                list.Add(new ChangelistUploadFile
                {
                    Path = file.Path,
                    SourcePath = file.SourcePath,
                    Action = "delete",
                    Content = Array.Empty<byte>()
                });
                continue;
            }
            var abs = Path.Combine(_stagingRoot, file.StagedPath);
            if (!File.Exists(abs)) throw new ChangelistException("暂存文件已丢失：" + file.Path, "staging_missing");
            list.Add(new ChangelistUploadFile
            {
                Path = file.Path,
                SourcePath = file.SourcePath,
                Action = file.Action,
                Content = File.ReadAllBytes(abs)
            });
        }
        return list;
    }

    private void DeleteStaged(ChangelistFile file)
    {
        try
        {
            var abs = Path.Combine(_stagingRoot, file.StagedPath);
            if (File.Exists(abs)) File.Delete(abs);
        }
        catch { }
    }

    private static string Stamp() => DateTimeOffset.Now.ToString("yyyy-MM-dd HH:mm");

    private static string Hex(byte[] bytes)
    {
        var chars = new char[bytes.Length * 2];
        const string alphabet = "0123456789abcdef";
        for (var i = 0; i < bytes.Length; i++)
        {
            chars[i * 2] = alphabet[bytes[i] >> 4];
            chars[i * 2 + 1] = alphabet[bytes[i] & 0xF];
        }
        return new string(chars);
    }
}

/// <summary>变更列表操作失败：code 对应 API 错误码。</summary>
public sealed class ChangelistException : Exception
{
    public ChangelistException(string message, string code) : base(message) => Code = code;

    public string Code { get; }
}
