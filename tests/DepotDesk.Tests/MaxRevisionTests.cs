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
/// v1.3.2：版本号上限来自 Gitea 里该文件的提交历史条数（commits?path=... 的总数），
/// 而不是本地提交计数；本地下载旧版本时只影响 #本地，上限仍是历史条数。
/// </summary>
public class MaxRevisionTests
{
    private const string Slug = "acme/demo";

    private static WebApplication BuildFake()
    {
        var builder = WebApplication.CreateBuilder();
        builder.Logging.ClearProviders();
        builder.WebHost.ConfigureKestrel(options => options.Listen(IPAddress.Loopback, 0));
        var fake = builder.Build();
        fake.MapGet("/api/v1/version", () => Results.Json(new { version = "1.22.3" }));
        fake.MapGet("/api/v1/user", () => Results.Json(new { login = "demo", full_name = "Demo User" }));
        fake.MapGet($"/api/v1/repos/{Slug}/settings/attachment",
            () => Results.Json(new { enabled = true, max_size = 50, max_files = 5 }));
        fake.MapGet($"/api/v1/repos/{Slug}/git/trees/main", () => Results.Json(new
        {
            tree = new[] { new { path = "docs/a.txt", size = 5, sha = "blob1", type = "blob" } }
        }));
        fake.MapGet($"/api/v1/repos/{Slug}/contents/{{**path}}",
            () => Results.Json(new { sha = "blob1", type = "file", path = "docs/a.txt" }));
        fake.MapGet($"/api/v1/repos/{Slug}/raw/{{**path}}", () => Results.Text("hello"));
        /* 该文件在 Gitea 的历史：两次提交都改到 docs/a.txt。 */
        fake.MapGet($"/api/v1/repos/{Slug}/commits", () => Results.Json(new object[]
        {
            new { sha = "c2", files = new[] { new { filename = "docs/a.txt" } } },
            new { sha = "c1", files = new[] { new { filename = "docs/a.txt" } } }
        }));
        return fake;
    }

    [Fact]
    public async Task TreeRev_UsesGiteaHistoryCount_NotLocalRevisions()
    {
        var fake = BuildFake();
        await fake.StartAsync();
        var giteaUrl = fake.Urls.First();
        try
        {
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

            /* 下载第 1 版：本地 #1，网盘上限应是历史条数 2。 */
            var download = await client.PostAsJsonAsync("/api/download", new
            {
                path = "docs/a.txt",
                rev = 1,
                policy = "Overwrite"
            });
            Assert.True(download.IsSuccessStatusCode, await download.Content.ReadAsStringAsync());

            var tree = await client.GetFromJsonAsync<JsonElement>("/api/gitea/tree");
            var file = tree.GetProperty("files").EnumerateArray()
                .First(f => f.GetProperty("path").GetString() == "docs/a.txt");
            Assert.Equal(2, file.GetProperty("rev").GetInt32());
            Assert.Equal(2, file.GetProperty("maxRev").GetInt32());
            Assert.Equal(1, file.GetProperty("localRev").GetInt32());
            Assert.Equal("outOfDate", file.GetProperty("state").GetString());

            var locals = await client.GetFromJsonAsync<JsonElement>("/api/files/locals");
            var local = locals.GetProperty("files").EnumerateArray()
                .First(f => f.GetProperty("path").GetString() == "docs/a.txt");
            Assert.Equal(2, local.GetProperty("maxRev").GetInt32());
            Assert.Equal(1, local.GetProperty("localRev").GetInt32());
        }
        finally
        {
            await fake.StopAsync();
        }
    }
}
