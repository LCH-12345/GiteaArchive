using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Server.Kestrel.Core;
using Microsoft.Extensions.Logging;
using Xunit;

namespace DepotDesk.Tests;

/// <summary>
/// v1.1.0：提交记录里带上上传者机器名；重传同一个文件后网盘版本号递增。
/// 用真实 Kestrel 假 Gitea + 真实本地代理跑完整链路。
/// </summary>
public class RevisionTests
{
    private const string Slug = "acme/demo";

    [Fact]
    public async Task Submit_RecordsMachineName_AndIncrementsVersion()
    {
        var commitBodies = new List<string>();

        var builder = WebApplication.CreateBuilder();
        builder.Logging.ClearProviders();
        builder.WebHost.ConfigureKestrel(options => options.Listen(IPAddress.Loopback, 0));
        var fake = builder.Build();
        fake.MapGet("/api/v1/version", () => Results.Json(new { version = "1.22.3" }));
        fake.MapGet("/api/v1/user", () => Results.Json(new { login = "demo", full_name = "Demo User" }));
        fake.MapGet($"/api/v1/repos/{Slug}/contents/{{**path}}", () => Results.NotFound());
        fake.MapGet($"/api/v1/repos/{Slug}/git/trees/main", () => Results.Json(new
        {
            tree = new[] { new { path = "docs/a.txt", size = 5, sha = "blob1", type = "blob" } }
        }));
        fake.MapGet($"/api/v1/repos/{Slug}/settings/attachment",
            () => Results.Json(new { enabled = true, max_size = 50, max_files = 5 }));
        fake.MapPost($"/api/v1/repos/{Slug}/contents", async (HttpRequest request) =>
        {
            using var reader = new StreamReader(request.Body);
            commitBodies.Add(await reader.ReadToEndAsync());
            return Results.Json(new
            {
                commit = new { sha = "c" + commitBodies.Count, html_url = "http://gitea/commit/c" }
            }, statusCode: 201);
        });
        await fake.StartAsync();
        var giteaUrl = fake.Urls.First();

        await using var env = await TestServer.StartAsync();
        var client = env.Client();

        var test = await client.PostAsJsonAsync("/api/gitea/test", new
        {
            url = giteaUrl,
            user = "demo",
            secret = "secret",
            authType = "password"
        });
        Assert.True(test.IsSuccessStatusCode, await test.Content.ReadAsStringAsync());

        var settings = await client.PutAsJsonAsync("/api/settings", new
        {
            root = env.Workspace,
            repo = Slug,
            branch = "main"
        });
        Assert.True(settings.IsSuccessStatusCode, await settings.Content.ReadAsStringAsync());

        var source = Path.Combine(env.Workspace, "source.txt");
        await File.WriteAllTextAsync(source, "hello");
        /* 工作区里已有本地副本：提交成功后应自动对齐版本并强制只读。 */
        var target = Path.Combine(env.Workspace, "docs", "a.txt");
        Directory.CreateDirectory(Path.GetDirectoryName(target)!);
        await File.WriteAllTextAsync(target, "old");

        async Task<int> SubmitAsync(string description)
        {
            var created = await client.PostAsJsonAsync("/api/changelists", new
            {
                description,
                files = new[]
                {
                    new { path = "docs/a.txt", sourcePath = source, action = "modify" }
                }
            });
            Assert.True(created.IsSuccessStatusCode, await created.Content.ReadAsStringAsync());
            var number = (await created.Content.ReadFromJsonAsync<JsonElement>())
                .GetProperty("changelist").GetProperty("number").GetInt32();
            var submit = await client.PostAsync($"/api/changelists/{number}/submit", null);
            Assert.True(submit.IsSuccessStatusCode, await submit.Content.ReadAsStringAsync());
            return number;
        }

        async Task<int> TreeRevAsync()
        {
            var tree = await client.GetFromJsonAsync<JsonElement>("/api/gitea/tree");
            var file = tree.GetProperty("files").EnumerateArray()
                .First(f => f.GetProperty("path").GetString() == "docs/a.txt");
            return file.GetProperty("rev").GetInt32();
        }

        await SubmitAsync("rev-one");
        Assert.Contains("Depot-Machine: " + Environment.MachineName, commitBodies[0]);
        Assert.Equal(1, await TreeRevAsync());
        var locals = await client.GetFromJsonAsync<JsonElement>("/api/files/locals");
        var local = locals.GetProperty("files").EnumerateArray()
            .First(f => f.GetProperty("path").GetString() == "docs/a.txt");
        Assert.True(local.GetProperty("exists").GetBoolean());
        Assert.True(local.GetProperty("readOnly").GetBoolean());
        Assert.Equal(1, local.GetProperty("localRev").GetInt32());
        Assert.Equal(1, local.GetProperty("maxRev").GetInt32());
        Assert.Equal("synced", local.GetProperty("state").GetString());
        Assert.False(local.GetProperty("changed").GetBoolean());

        var treeOne = await client.GetFromJsonAsync<JsonElement>("/api/gitea/tree");
        var remoteOne = treeOne.GetProperty("files").EnumerateArray()
            .First(f => f.GetProperty("path").GetString() == "docs/a.txt");
        Assert.Equal("synced", remoteOne.GetProperty("state").GetString());
        Assert.Equal(1, remoteOne.GetProperty("localRev").GetInt32());
        Assert.Equal(1, remoteOne.GetProperty("maxRev").GetInt32());

        /* 再改一份本地内容并重传：版本推进到 2，仍强制只读。 */
        File.SetAttributes(target, FileAttributes.Normal);
        await File.WriteAllTextAsync(target, "new");
        await SubmitAsync("rev-two");
        Assert.Equal(2, await TreeRevAsync());
        locals = await client.GetFromJsonAsync<JsonElement>("/api/files/locals");
        local = locals.GetProperty("files").EnumerateArray()
            .First(f => f.GetProperty("path").GetString() == "docs/a.txt");
        Assert.True(local.GetProperty("readOnly").GetBoolean());
        Assert.Equal(2, local.GetProperty("localRev").GetInt32());
        Assert.False(local.GetProperty("changed").GetBoolean());

        await fake.StopAsync();
    }
}
