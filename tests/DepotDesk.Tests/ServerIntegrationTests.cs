using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using DepotDesk.Core;
using Xunit;

namespace DepotDesk.Tests;

public class ServerIntegrationTests
{
    [Fact]
    public async Task Health_IsOpen_ButOtherApisNeedToken()
    {
        await using var env = await TestServer.StartAsync();
        using var anonymous = env.Client(withToken: false);

        var health = await anonymous.GetAsync("/api/health");
        Assert.Equal(HttpStatusCode.OK, health.StatusCode);

        var bootstrap = await anonymous.GetAsync("/api/bootstrap");
        Assert.Equal(HttpStatusCode.Unauthorized, bootstrap.StatusCode);

        using var wrong = env.Client(withToken: false);
        wrong.DefaultRequestHeaders.Add("X-Depot-Token", "wrong");
        var rejected = await wrong.GetAsync("/api/state");
        Assert.Equal(HttpStatusCode.Unauthorized, rejected.StatusCode);
    }

    [Fact]
    public async Task Index_InjectsTokenAndConfig()
    {
        await using var env = await TestServer.StartAsync();
        using var client = env.Client(withToken: false);

        var response = await client.GetAsync("/");
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var html = await response.Content.ReadAsStringAsync();
        Assert.Contains("window.DEPOT_DESK", html);
        Assert.Contains(env.Server.Token, html);
        Assert.Contains("mode", html);

        var appJs = await client.GetAsync("/app.js");
        Assert.Equal(HttpStatusCode.OK, appJs.StatusCode);
    }

    [Fact]
    public async Task Bootstrap_ExposesWorkspaceLimitsAndSelfCheck()
    {
        await using var env = await TestServer.StartAsync();
        using var client = env.Client();

        using var doc = JsonDocument.Parse(await client.GetStringAsync("/api/bootstrap"));
        var root = doc.RootElement;
        Assert.True(root.GetProperty("ok").GetBoolean());
        Assert.Equal("test", root.GetProperty("mode").GetString());

        var workspace = root.GetProperty("workspace");
        Assert.Equal(PathRules.NormalizeRoot(env.Workspace), workspace.GetProperty("root").GetString());
        /* v0.3.1：默认根不再是 C:\，而是可写的实际目录。 */
        Assert.Equal(PathRules.NormalizeRoot(env.Workspace), workspace.GetProperty("defaultRoot").GetString());

        Assert.Equal(100, root.GetProperty("limits").GetProperty("filesPerBatch").GetInt32());
        Assert.Equal(0, root.GetProperty("locals").GetArrayLength());
        Assert.True(root.GetProperty("selfcheck").GetProperty("ok").GetBoolean());
    }

    [Fact]
    public async Task Settings_ValidatesRepoAndPersists()
    {
        await using var env = await TestServer.StartAsync();
        using var client = env.Client();

        var invalid = await client.PutAsJsonAsync("/api/settings",
            new { root = env.Workspace, repo = "not-a-slug", branch = "main" });
        Assert.Equal(HttpStatusCode.UnprocessableEntity, invalid.StatusCode);
        using (var error = JsonDocument.Parse(await invalid.Content.ReadAsStringAsync()))
        {
            Assert.Equal("invalid_repo", error.RootElement.GetProperty("error").GetString());
        }

        var valid = await client.PutAsJsonAsync("/api/settings",
            new { root = env.Workspace, repo = "team/app", branch = "dev" });
        Assert.Equal(HttpStatusCode.OK, valid.StatusCode);

        using var boot = JsonDocument.Parse(await client.GetStringAsync("/api/bootstrap"));
        Assert.Equal("team/app", boot.RootElement.GetProperty("workspace").GetProperty("repo").GetString());
        Assert.Equal("dev", boot.RootElement.GetProperty("workspace").GetProperty("branch").GetString());
    }

    [Fact]
    public async Task Download_LandsReadonlyBacksUpAndReportsLocals()
    {
        await using var env = await TestServer.StartAsync();
        using var client = env.Client();

        var first = await client.PostAsJsonAsync("/api/download",
            new { path = @"D:\A\B\C\E.txt", rev = 3 });
        Assert.Equal(HttpStatusCode.OK, first.StatusCode);
        using var firstDoc = JsonDocument.Parse(await first.Content.ReadAsStringAsync());
        var firstBody = firstDoc.RootElement;
        Assert.True(firstBody.GetProperty("ok").GetBoolean());
        Assert.Equal("A/B/C/E.txt", firstBody.GetProperty("repoPath").GetString());
        Assert.True(firstBody.GetProperty("placeholder").GetBoolean());

        var target = firstBody.GetProperty("target").GetString()!;
        Assert.Equal(Path.Combine(env.Workspace, "A", "B", "C", "E.txt"), target);
        Assert.True(File.Exists(target));
        Assert.True((File.GetAttributes(target) & FileAttributes.ReadOnly) != 0);

        using var boot = JsonDocument.Parse(await client.GetStringAsync("/api/bootstrap"));
        var local = boot.RootElement.GetProperty("locals").EnumerateArray()
            .First(item => item.GetProperty("path").GetString() == "A/B/C/E.txt");
        Assert.True(local.GetProperty("exists").GetBoolean());
        Assert.True(local.GetProperty("readOnly").GetBoolean());
        Assert.Equal(3, local.GetProperty("localRev").GetInt32());

        var skip = await client.PostAsJsonAsync("/api/download",
            new { path = @"D:\A\B\C\E.txt", rev = 4, policy = "skip" });
        using var skipDoc = JsonDocument.Parse(await skip.Content.ReadAsStringAsync());
        Assert.True(skipDoc.RootElement.GetProperty("skipped").GetBoolean());

        var overwrite = await client.PostAsJsonAsync("/api/download",
            new { path = @"D:\A\B\C\E.txt", rev = 4, policy = "overwrite" });
        using var overwriteDoc = JsonDocument.Parse(await overwrite.Content.ReadAsStringAsync());
        var backup = overwriteDoc.RootElement.GetProperty("backup").GetString();
        Assert.False(string.IsNullOrWhiteSpace(backup));
        Assert.True(File.Exists(backup!));
        Assert.Contains(Path.Combine(".depotdesk", "backup"), backup!);

        var unlock = await client.PostAsJsonAsync("/api/files/readonly",
            new { path = "A/B/C/E.txt", readOnly = false });
        Assert.Equal(HttpStatusCode.OK, unlock.StatusCode);
        Assert.False((File.GetAttributes(target) & FileAttributes.ReadOnly) != 0);
        using var unlockDoc = JsonDocument.Parse(await unlock.Content.ReadAsStringAsync());
        Assert.False(unlockDoc.RootElement.GetProperty("file").GetProperty("readOnly").GetBoolean());
    }

    [Fact]
    public async Task Download_RejectsPathEscapingWorkspace()
    {
        await using var env = await TestServer.StartAsync();
        using var client = env.Client();

        var response = await client.PostAsJsonAsync("/api/download",
            new { path = "..\\..\\evil.txt", rev = 1 });
        Assert.Equal(HttpStatusCode.UnprocessableEntity, response.StatusCode);
        using var doc = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        Assert.Equal("invalid_path", doc.RootElement.GetProperty("error").GetString());
        Assert.False(File.Exists(Path.Combine(env.Workspace, "evil.txt")));
    }

    [Fact]
    public async Task Open_RefusesPathsOutsideRoot()
    {
        await using var env = await TestServer.StartAsync();
        using var client = env.Client();

        var response = await client.PostAsJsonAsync("/api/open",
            new { path = @"C:\Windows\notepad.exe" });
        Assert.Equal(HttpStatusCode.UnprocessableEntity, response.StatusCode);
        using var doc = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        Assert.Equal("outside_root", doc.RootElement.GetProperty("error").GetString());
    }

    [Fact]
    public async Task GiteaTest_FailsGracefullyWithoutConnection()
    {
        await using var env = await TestServer.StartAsync();
        using var client = env.Client();

        var response = await client.PostAsJsonAsync("/api/gitea/test",
            new { url = "http://127.0.0.1:1", user = "tester", secret = "secret", authType = "basic" });
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        using var doc = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        Assert.False(doc.RootElement.GetProperty("ok").GetBoolean());
        Assert.False(string.IsNullOrWhiteSpace(doc.RootElement.GetProperty("error").GetString()));
    }

    [Fact]
    public async Task SelfCheck_RerunsThroughApi()
    {
        await using var env = await TestServer.StartAsync();
        using var client = env.Client();

        var response = await client.PostAsync("/api/selfcheck", null);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        using var doc = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        Assert.True(doc.RootElement.GetProperty("ok").GetBoolean());
        Assert.True(File.Exists(Path.Combine(env.StateDir, "selfcheck.json")));
    }

    [Fact]
    public async Task Changelists_CreateListRemoveAndValidate()
    {
        await using var env = await TestServer.StartAsync();
        using var client = env.Client();

        var empty = await client.GetFromJsonAsync<JsonElement>("/api/changelists");
        Assert.Empty(empty.GetProperty("changelists").EnumerateArray());

        var payload = new
        {
            description = "调整首页卡片",
            files = new[]
            {
                new
                {
                    path = "pages/index.html",
                    sourcePath = @"D:\Work\pages\index.html",
                    action = "modify",
                    data = Convert.ToBase64String("hello"u8.ToArray())
                }
            }
        };
        var created = await client.PostAsJsonAsync("/api/changelists", payload);
        Assert.Equal(HttpStatusCode.OK, created.StatusCode);
        using var createdDoc = JsonDocument.Parse(await created.Content.ReadAsStringAsync());
        var cl = createdDoc.RootElement.GetProperty("changelist");
        var number = cl.GetProperty("number").GetInt32();
        Assert.Equal("pending", cl.GetProperty("status").GetString());
        Assert.Equal(64, cl.GetProperty("files")[0].GetProperty("sha256").GetString()!.Length);
        Assert.True(File.Exists(Path.Combine(env.StateDir, "staging", "CL-" + number, "pages", "index.html")));

        var list = await client.GetFromJsonAsync<JsonElement>("/api/changelists");
        Assert.Single(list.GetProperty("changelists").EnumerateArray());

        var removed = await client.PostAsJsonAsync($"/api/changelists/{number}/remove-file",
            new { path = "pages/index.html" });
        Assert.Equal(HttpStatusCode.OK, removed.StatusCode);
        using var removedDoc = JsonDocument.Parse(await removed.Content.ReadAsStringAsync());
        Assert.Empty(removedDoc.RootElement.GetProperty("changelist").GetProperty("files").EnumerateArray());

        var invalid = await client.PostAsJsonAsync("/api/changelists", new
        {
            description = "有 空格",
            files = new[] { new { path = "src/a.txt", data = "eA==" } }
        });
        Assert.Equal(HttpStatusCode.UnprocessableEntity, invalid.StatusCode);
        using var invalidDoc = JsonDocument.Parse(await invalid.Content.ReadAsStringAsync());
        Assert.Equal("invalid_description", invalidDoc.RootElement.GetProperty("error").GetString());
    }

    [Fact]
    public async Task Changelists_SubmitAndShelveNeedGitea()
    {
        await using var env = await TestServer.StartAsync();
        using var client = env.Client();

        var created = await client.PostAsJsonAsync("/api/changelists", new
        {
            description = "离线提交",
            files = new[] { new { path = "src/a.txt", data = "eA==" } }
        });
        using var doc = JsonDocument.Parse(await created.Content.ReadAsStringAsync());
        var number = doc.RootElement.GetProperty("changelist").GetProperty("number").GetInt32();

        var submit = await client.PostAsync($"/api/changelists/{number}/submit", null);
        Assert.Equal(HttpStatusCode.Conflict, submit.StatusCode);
        using var submitDoc = JsonDocument.Parse(await submit.Content.ReadAsStringAsync());
        Assert.Equal("gitea_not_connected", submitDoc.RootElement.GetProperty("error").GetString());

        var shelve = await client.PostAsync($"/api/changelists/{number}/shelve", null);
        Assert.Equal(HttpStatusCode.Conflict, shelve.StatusCode);

        var unshelve = await client.PostAsync($"/api/changelists/{number}/unshelve", null);
        Assert.Equal(HttpStatusCode.OK, unshelve.StatusCode);
    }

    [Fact]
    public async Task GiteaReadEndpoints_ReportDisconnectedWithoutSession()
    {
        await using var env = await TestServer.StartAsync();
        using var client = env.Client();

        foreach (var path in new[] { "/api/gitea/tree", "/api/gitea/history", "/api/gitea/tags" })
        {
            var response = await client.GetAsync(path);
            Assert.Equal(HttpStatusCode.OK, response.StatusCode);
            using var doc = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
            Assert.False(doc.RootElement.GetProperty("connected").GetBoolean());
        }
    }

    [Fact]
    public async Task LoginHint_IsPersistedWithoutSecret()
    {
        await using var env = await TestServer.StartAsync();
        using var client = env.Client();

        using var initial = JsonDocument.Parse(await client.GetStringAsync("/api/login-hint"));
        Assert.Equal("", initial.RootElement.GetProperty("url").GetString());
        Assert.Equal("", initial.RootElement.GetProperty("user").GetString());

        var saved = await client.PostAsJsonAsync("/api/login-hint",
            new { url = "http://127.0.0.1:3030", user = "Luochenhao" });
        Assert.Equal(HttpStatusCode.OK, saved.StatusCode);

        using var hint = JsonDocument.Parse(await client.GetStringAsync("/api/login-hint"));
        Assert.Equal("http://127.0.0.1:3030", hint.RootElement.GetProperty("url").GetString());
        Assert.Equal("Luochenhao", hint.RootElement.GetProperty("user").GetString());

        // 回填信息落在 state.json；不能出现密码 / 令牌字段。
        var state = await File.ReadAllTextAsync(env.Server.Store.FilePath);
        Assert.Contains("login_url", state, StringComparison.Ordinal);
        Assert.Contains("login_user", state, StringComparison.Ordinal);
        Assert.DoesNotContain("password", state, StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain("secret", state, StringComparison.OrdinalIgnoreCase);
    }
}
