using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using DepotDesk.Core;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Server.Kestrel.Core;
using Microsoft.Extensions.Logging;
using Xunit;

namespace DepotDesk.Tests;

/// <summary>
/// v0.3.0 全功能：单文件历史、提交差异、实例限额、删除远端文件、按标签下载、分批上传。
/// 用真实 Kestrel 假 Gitea 验证请求路径与解析结果。
/// </summary>
public class FullFeatureTests
{
    private const string Slug = "acme/demo";

    private static async Task<(WebApplication App, string Url)> StartAsync(Action<WebApplication> routes)
    {
        var builder = WebApplication.CreateBuilder();
        builder.Logging.ClearProviders();
        builder.WebHost.ConfigureKestrel(options => options.Listen(IPAddress.Loopback, 0));
        var app = builder.Build();
        app.MapGet("/api/v1/version", () => Results.Json(new { version = "1.22.3" }));
        app.MapGet("/api/v1/user", (HttpRequest request) => request.Headers.Authorization.Count == 0
            ? Results.StatusCode(401)
            : Results.Json(new { login = "demo", full_name = "Demo User" }));
        routes(app);
        await app.StartAsync();
        return (app, app.Urls.First());
    }

    private static async Task<GiteaClient> ConnectAsync(string url)
    {
        var client = new GiteaClient();
        var test = await client.TestAsync(url, "demo", "secret", "password");
        Assert.True(test.Ok, test.Error);
        return client;
    }

    [Fact]
    public async Task FileHistory_And_Diff_AreReadFromGitea()
    {
        var (app, url) = await StartAsync(app =>
        {
            app.MapGet("/api/v1/repos/" + Slug + "/commits", () => Results.Json(new object[]
            {
                new
                {
                    sha = "abc1234def5678",
                    html_url = "http://gitea/acme/demo/commit/abc1234def5678",
                    commit = new
                    {
                        message = "CL-42 修改说明\n\nDepot-Change: CL-42",
                        author = new { name = "张三", date = "2026-11-30T10:00:00+08:00" }
                    },
                    files = new object[] { new { filename = "docs/a.txt", status = "modified" } }
                }
            }));
            app.MapGet("/api/v1/repos/" + Slug + "/git/commits/{sha}.diff", (string sha) =>
                Results.Text("diff --git a/a.txt b/a.txt\n+新增一行\n-旧行\n", "text/plain"));
        });

        try
        {
            using var client = await ConnectAsync(url);

            var history = await client.GetCommitsForPathAsync(Slug, "main", "docs/a.txt");
            Assert.Single(history);
            Assert.Equal(42, history[0].Cl);
            Assert.Equal("abc1234", history[0].ShortSha);
            Assert.Equal("张三", history[0].Author);
            Assert.Equal("docs/a.txt", history[0].Files[0].Path);
            Assert.Equal("modify", history[0].Files[0].Action);
            Assert.Equal(1, history[0].Files[0].Rev);

            var diff = await client.GetDiffAsync(Slug, "abc1234def5678");
            Assert.False(diff.Truncated);
            Assert.Contains("+新增一行", diff.Text, StringComparison.Ordinal);

            var shorter = await client.GetDiffAsync(Slug, "abc1234def5678", maxChars: 10);
            Assert.True(shorter.Truncated);
            Assert.Equal(10, shorter.Text.Length);
        }
        finally
        {
            await app.StopAsync();
            await app.DisposeAsync();
        }
    }

    [Fact]
    public async Task Limits_ReadAttachmentMaxSizeInMegabytes()
    {
        var (app, url) = await StartAsync(app =>
            app.MapGet("/api/v1/settings/attachment",
                () => Results.Json(new { max_size = 20L, max_files = 5 })));

        try
        {
            using var client = await ConnectAsync(url);
            var limits = await client.GetLimitsAsync(Slug);
            Assert.Equal(20, limits.FileSizeMb);
            Assert.Equal("gitea", limits.Source);
            Assert.Equal(100, limits.FilesPerBatch);
        }
        finally
        {
            await app.StopAsync();
            await app.DisposeAsync();
        }
    }

    [Fact]
    public async Task DeleteRemoteFile_SendsCurrentShaAndReturnsNewCommit()
    {
        string? seenBody = null;
        var (app, url) = await StartAsync(app =>
        {
            app.MapGet("/api/v1/repos/" + Slug + "/contents/{**path}", () =>
                Results.Json(new { sha = "oldsha123", type = "file" }));
            app.MapDelete("/api/v1/repos/" + Slug + "/contents/{**path}", async (HttpRequest request) =>
            {
                using var reader = new StreamReader(request.Body, Encoding.UTF8);
                seenBody = await reader.ReadToEndAsync();
                return Results.Json(new { commit = new { sha = "newsha456" } });
            });
        });

        try
        {
            using var client = await ConnectAsync(url);
            var result = await client.DeleteFileAsync(Slug, "main", "docs/a.txt", "删除 a.txt");

            Assert.Equal("newsha456", result.Sha);
            Assert.NotNull(seenBody);
            using var doc = JsonDocument.Parse(seenBody!);
            Assert.Equal("oldsha123", doc.RootElement.GetProperty("sha").GetString());
            Assert.Equal("main", doc.RootElement.GetProperty("branch").GetString());
            Assert.Equal("删除 a.txt", doc.RootElement.GetProperty("message").GetString());
        }
        finally
        {
            await app.StopAsync();
            await app.DisposeAsync();
        }
    }

    [Fact]
    public async Task CommitFiles_UsesContentsApi_OneCommitAndUpdatesExistingFile()
    {
        var posts = 0;
        string? body = null;
        var (app, url) = await StartAsync(app =>
        {
            app.MapGet("/api/v1/repos/" + Slug + "/contents/{**path}", (string path) =>
                path == "src/f2.txt"
                    ? Results.Json(new { sha = "oldsha2", type = "file" })
                    : Results.NotFound());
            app.MapPost("/api/v1/repos/" + Slug + "/contents", async (HttpRequest request) =>
            {
                posts++;
                using var reader = new StreamReader(request.Body, Encoding.UTF8);
                body = await reader.ReadToEndAsync();
                return Results.Json(new { commit = new { sha = "commit2", html_url = "http://gitea/commit/commit2" } });
            });
        });

        try
        {
            using var client = await ConnectAsync(url);
            var files = Enumerable.Range(1, 5).Select(i => new ChangelistUploadFile
            {
                Path = "src/f" + i + ".txt",
                Action = "add",
                Content = Encoding.UTF8.GetBytes("file " + i)
            }).ToList();

            var batches = new List<int>();
            var result = await client.CommitFilesAsync(Slug, "main", "CL-7 多文件提交", files,
                batchSize: 2, onBatch: (n, total) => batches.Add(n));

            Assert.Equal("commit2", result.Sha);
            Assert.Equal(1, result.Batches);
            Assert.Equal(5, result.FileCount);
            Assert.Equal(1, posts);
            Assert.Equal(new[] { 1 }, batches);
            Assert.NotNull(body);
            using var doc = JsonDocument.Parse(body!);
            Assert.Equal("main", doc.RootElement.GetProperty("branch").GetString());
            Assert.Equal("CL-7 多文件提交", doc.RootElement.GetProperty("message").GetString());
            var ops = doc.RootElement.GetProperty("files").EnumerateArray().ToList();
            Assert.Equal(5, ops.Count);
            Assert.Equal("create", ops[0].GetProperty("operation").GetString());
            Assert.Equal("update", ops[1].GetProperty("operation").GetString());
            Assert.Equal("oldsha2", ops[1].GetProperty("sha").GetString());
            Assert.Equal("file 1",
                Encoding.UTF8.GetString(Convert.FromBase64String(ops[0].GetProperty("content").GetString()!)));
        }
        finally
        {
            await app.StopAsync();
            await app.DisposeAsync();
        }
    }

    /// <summary>
    /// 大请求回归：base64 的 '+' 不能被写成 \\u002B。几十 MB 的转义 JSON 会让 Gitea 卡到超时
    /// （实测 10 个文件、35 MB 时 >300 秒），因此发送端必须用宽松转义。
    /// </summary>
    [Fact]
    public async Task CommitFiles_DoesNotEscapeBase64Plus()
    {
        string? body = null;
        var (app, url) = await StartAsync(app =>
        {
            app.MapGet("/api/v1/repos/" + Slug + "/contents/{**path}", () => Results.NotFound());
            app.MapPost("/api/v1/repos/" + Slug + "/contents", async (HttpRequest request) =>
            {
                using var reader = new StreamReader(request.Body, Encoding.UTF8);
                body = await reader.ReadToEndAsync();
                return Results.Json(new { commit = new { sha = "commit3" } });
            });
        });

        try
        {
            using var client = await ConnectAsync(url);
            var files = new List<ChangelistUploadFile>
            {
                new() { Path = "src/plus.bin", Action = "add", Content = new byte[] { 0xFB } }
            };

            await client.CommitFilesAsync(Slug, "main", "CL-9 plus", files);

            Assert.NotNull(body);
            Assert.Contains("+w==", body);
            Assert.DoesNotContain("\\u002B", body);
        }
        finally
        {
            await app.StopAsync();
            await app.DisposeAsync();
        }
    }

    [Fact]
    public async Task CommitFiles_TargetRefBecomesNewBranch()
    {
        string? body = null;
        var (app, url) = await StartAsync(app =>
        {
            app.MapGet("/api/v1/repos/" + Slug + "/contents/{**path}", () => Results.NotFound());
            app.MapPost("/api/v1/repos/" + Slug + "/contents", async (HttpRequest request) =>
            {
                using var reader = new StreamReader(request.Body, Encoding.UTF8);
                body = await reader.ReadToEndAsync();
                return Results.Json(new { commit = new { sha = "shelfsha", html_url = "http://gitea/commit/shelfsha" } });
            });
        });

        try
        {
            using var client = await ConnectAsync(url);
            var result = await client.CommitFilesAsync(Slug, "main", "CL-3 搁置",
                new List<ChangelistUploadFile> { new() { Path = "a.txt", Content = Encoding.UTF8.GetBytes("a") } },
                targetRef: "refs/depotdesk/shelved/CL-3");

            Assert.Equal("shelfsha", result.Sha);
            using var doc = JsonDocument.Parse(body!);
            Assert.Equal("depotdesk/shelved/CL-3", doc.RootElement.GetProperty("new_branch").GetString());
        }
        finally
        {
            await app.StopAsync();
            await app.DisposeAsync();
        }
    }

    [Fact]
    public async Task CommitFiles_RejectsOversize()
    {
        var (app, url) = await StartAsync(app =>
            app.MapGet("/api/v1/repos/" + Slug + "/contents/{**path}", () => Results.NotFound()));

        try
        {
            using var client = await ConnectAsync(url);
            var oversize = new List<ChangelistUploadFile>
            {
                new() { Path = "src/big.bin", Content = new byte[1024] }
            };
            var ex = await Assert.ThrowsAsync<GiteaException>(() =>
                client.CommitFilesAsync(Slug, "main", "CL-8", oversize, maxFileBytes: 100));
            Assert.Equal(413, ex.Status);

            /* 恰好等于上限也必须拒绝：规则是“严格小于 50 MB”。 */
            var edge = new List<ChangelistUploadFile>
            {
                new() { Path = "src/edge.bin", Content = new byte[100] }
            };
            var edgeEx = await Assert.ThrowsAsync<GiteaException>(() =>
                client.CommitFilesAsync(Slug, "main", "CL-9", edge, maxFileBytes: 100));
            Assert.Equal(413, edgeEx.Status);
        }
        finally
        {
            await app.StopAsync();
            await app.DisposeAsync();
        }
    }

    [Fact]
    public async Task CommitFiles_Delete_UsesCurrentShaAndNoContent()
    {
        string? body = null;
        var (app, url) = await StartAsync(app =>
        {
            app.MapGet("/api/v1/repos/" + Slug + "/contents/{**path}", () =>
                Results.Json(new { sha = "oldsha", type = "file" }));
            app.MapPost("/api/v1/repos/" + Slug + "/contents", async (HttpRequest request) =>
            {
                using var reader = new StreamReader(request.Body, Encoding.UTF8);
                body = await reader.ReadToEndAsync();
                return Results.Json(new { commit = new { sha = "delsha", html_url = "http://gitea/commit/delsha" } });
            });
        });

        try
        {
            using var client = await ConnectAsync(url);
            var files = new List<ChangelistUploadFile>
            {
                new() { Path = "docs/old.txt", Action = "delete" }
            };
            var result = await client.CommitFilesAsync(Slug, "main", "CL-9 删除旧文件", files);

            Assert.Equal("delsha", result.Sha);
            Assert.NotNull(body);
            using var doc = JsonDocument.Parse(body!);
            var op = Assert.Single(doc.RootElement.GetProperty("files").EnumerateArray());
            Assert.Equal("delete", op.GetProperty("operation").GetString());
            Assert.Equal("docs/old.txt", op.GetProperty("path").GetString());
            Assert.Equal("oldsha", op.GetProperty("sha").GetString());
            Assert.False(op.TryGetProperty("content", out _));
        }
        finally
        {
            await app.StopAsync();
            await app.DisposeAsync();
        }
    }

    [Fact]
    public async Task CommitFiles_Delete_MissingRemoteFileReports404()
    {
        var (app, url) = await StartAsync(app =>
            app.MapGet("/api/v1/repos/" + Slug + "/contents/{**path}", () => Results.NotFound()));

        try
        {
            using var client = await ConnectAsync(url);
            var files = new List<ChangelistUploadFile>
            {
                new() { Path = "docs/old.txt", Action = "delete" }
            };
            var ex = await Assert.ThrowsAsync<GiteaException>(() =>
                client.CommitFilesAsync(Slug, "main", "CL-10", files));
            Assert.Equal(404, ex.Status);
            Assert.Contains("远端不存在文件", ex.Message, StringComparison.Ordinal);
        }
        finally
        {
            await app.StopAsync();
            await app.DisposeAsync();
        }
    }

    [Fact]
    public async Task TagDownload_LandsNewFile_AndSkipsModifiedLocalFile()
    {
        var (app, url) = await StartAsync(app =>
        {
            app.MapGet("/api/v1/repos/" + Slug + "/tags/v1.0", () =>
                Results.Json(new { name = "v1.0", commit = new { sha = "tagsha123" } }));
            app.MapGet("/api/v1/repos/" + Slug + "/git/trees/tagsha123", () => Results.Json(new
            {
                tree = new object[]
                {
                    new { path = "docs/a.txt", type = "blob", size = 6, sha = "s1" },
                    new { path = "docs/b.txt", type = "blob", size = 6, sha = "s2" }
                }
            }));
            app.MapGet("/api/v1/repos/" + Slug + "/raw/docs/a.txt", () => Results.Text("fresh-a"));
            app.MapGet("/api/v1/repos/" + Slug + "/raw/docs/b.txt", () => Results.Text("remote-b"));
        });

        var root = Path.Combine(Path.GetTempPath(), "depotdesk-tag-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(Path.Combine(root, "docs"));
        var localB = Path.Combine(root, "docs", "b.txt");
        await File.WriteAllTextAsync(localB, "local-edited");

        try
        {
            using var client = await ConnectAsync(url);
            var result = await TagDownloader.DownloadAsync(client, Slug, "v1.0", root);

            Assert.Equal(2, result.Total);
            Assert.Equal(1, result.Landed);
            Assert.Equal(1, result.Skipped);
            Assert.Equal("tagsha123", result.Sha);

            var a = Path.Combine(root, "docs", "a.txt");
            Assert.True(File.Exists(a));
            Assert.Equal("fresh-a", await File.ReadAllTextAsync(a));
            Assert.True((File.GetAttributes(a) & FileAttributes.ReadOnly) != 0);
            Assert.Equal("local-edited", await File.ReadAllTextAsync(localB));
            Assert.Contains(result.Files, f => f.Skipped && f.RepoPath == "docs/b.txt");
        }
        finally
        {
            await app.StopAsync();
            await app.DisposeAsync();
            foreach (var file in Directory.GetFiles(root, "*", SearchOption.AllDirectories))
                File.SetAttributes(file, FileAttributes.Normal);
            Directory.Delete(root, recursive: true);
        }
    }

    [Fact]
    public async Task ListRepos_ParsesVisibleRepositories()
    {
        var (app, url) = await StartAsync(app =>
            app.MapGet("/api/v1/user/repos", () => Results.Json(new object[]
            {
                new
                {
                    full_name = "Luochenhao/test",
                    name = "test",
                    default_branch = "main",
                    @private = false,
                    description = "demo repo",
                    updated_at = "2026-11-30T10:00:00Z",
                    owner = new { login = "Luochenhao" }
                },
                new
                {
                    full_name = "Luochenhao/secret",
                    name = "secret",
                    default_branch = "master",
                    @private = true,
                    updated_at = "2026-11-29T08:00:00Z",
                    owner = new { login = "Luochenhao" }
                }
            })));

        try
        {
            using var client = await ConnectAsync(url);
            var repos = await client.ListReposAsync();

            Assert.Equal(2, repos.Count);
            Assert.Equal("Luochenhao/test", repos[0].FullName);
            Assert.Equal("Luochenhao", repos[0].Owner);
            Assert.Equal("main", repos[0].DefaultBranch);
            Assert.False(repos[0].Private);
            Assert.Equal("master", repos[1].DefaultBranch);
            Assert.True(repos[1].Private);
        }
        finally
        {
            await app.StopAsync();
            await app.DisposeAsync();
        }
    }

    [Fact]
    public async Task ReposEndpoint_RequiresConnection()
    {
        await using var env = await TestServer.StartAsync();
        using var http = env.Client();
        using var response = await http.GetAsync("/api/gitea/repos");

        Assert.Equal(HttpStatusCode.Conflict, response.StatusCode);
        var body = await response.Content.ReadAsStringAsync();
        Assert.Contains("gitea_not_connected", body, StringComparison.Ordinal);
    }

    [Fact]
    public async Task SaveSettings_AcceptsDriveRoot_WhenItExists()
    {
        await using var env = await TestServer.StartAsync();
        using var http = env.Client();

        var response = await http.PutAsJsonAsync("/api/settings",
            new { root = "C:\\", repo = "acme/demo", branch = "main" });

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        using var doc = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        Assert.Equal("C:\\", doc.RootElement.GetProperty("workspace").GetProperty("root").GetString());
    }

    [Fact]
    public async Task CreateChangelist_ReadsAbsoluteSourcePath_WhenDataIsEmpty()
    {
        await using var env = await TestServer.StartAsync();
        using var http = env.Client();

        var source = Path.Combine(Path.GetTempPath(), "depotdesk-note-" + Guid.NewGuid().ToString("N") + ".md");
        var bytes = Encoding.UTF8.GetBytes("# 学习笔记\n真实路径上传\n");
        await File.WriteAllBytesAsync(source, bytes);
        try
        {
            var response = await http.PostAsJsonAsync("/api/changelists", new
            {
                description = "上传学习笔记",
                files = new[]
                {
                    new
                    {
                        path = "notes/从零做一个AI项目-学习笔记.md",
                        sourcePath = source,
                        action = "add",
                        data = ""
                    }
                }
            });

            Assert.Equal(HttpStatusCode.OK, response.StatusCode);
            using var doc = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
            var cl = doc.RootElement.GetProperty("changelist");
            var file = cl.GetProperty("files")[0];
            Assert.Equal(bytes.Length, file.GetProperty("size").GetInt64());
            Assert.Equal(64, file.GetProperty("sha256").GetString()!.Length);

            var staged = Path.Combine(env.StateDir, "staging", "CL-" + cl.GetProperty("number").GetInt32(),
                "notes", "从零做一个AI项目-学习笔记.md");
            Assert.True(File.Exists(staged));
            Assert.Equal(bytes, await File.ReadAllBytesAsync(staged));
        }
        finally
        {
            File.Delete(source);
        }
    }

    [Fact]
    public async Task Bootstrap_DefaultRoot_IsTheProvidedWritableRoot()
    {
        await using var env = await TestServer.StartAsync();
        using var http = env.Client();

        var boot = await http.GetFromJsonAsync<JsonElement>("/api/bootstrap");
        var def = boot.GetProperty("workspace").GetProperty("defaultRoot").GetString();

        Assert.False(string.IsNullOrWhiteSpace(def));
        Assert.False(PathRules.IsDriveRoot(def));
        Assert.Equal(PathRules.NormalizeRoot(env.Workspace), def);
    }
}
