using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Xunit;

namespace DepotDesk.Tests;

/// <summary>报错日志与文件大小读取（原生选择框显示真实大小）。</summary>
public class ErrorLogTests
{
    [Fact]
    public async Task Logs_CanAppendListAndClear()
    {
        await using var env = await TestServer.StartAsync();
        using var client = env.Client();

        var append = await client.PostAsJsonAsync("/api/logs", new
        {
            level = "error",
            source = "web",
            message = "boom: something failed",
            detail = "at demo()"
        });
        Assert.Equal(HttpStatusCode.OK, append.StatusCode);

        var listed = await client.GetFromJsonAsync<JsonElement>("/api/logs?limit=20");
        Assert.True(listed.GetProperty("ok").GetBoolean());
        var entries = listed.GetProperty("entries");
        Assert.Equal(1, entries.GetArrayLength());
        Assert.Equal("boom: something failed", entries[0].GetProperty("message").GetString());
        Assert.Equal("web", entries[0].GetProperty("source").GetString());
        Assert.Equal("at demo()", entries[0].GetProperty("detail").GetString());
        Assert.False(string.IsNullOrWhiteSpace(entries[0].GetProperty("time").GetString()));

        var delete = await client.SendAsync(new HttpRequestMessage(HttpMethod.Delete, "/api/logs"));
        Assert.Equal(HttpStatusCode.OK, delete.StatusCode);
        var cleared = await delete.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(1, cleared.GetProperty("cleared").GetInt32());

        var empty = await client.GetFromJsonAsync<JsonElement>("/api/logs");
        Assert.Equal(0, empty.GetProperty("entries").GetArrayLength());
    }

    [Fact]
    public async Task FilesStat_ReturnsRealSizeAndMissingFlag()
    {
        await using var env = await TestServer.StartAsync();
        using var client = env.Client();

        var file = Path.Combine(env.Workspace, "stat-target.txt");
        await File.WriteAllTextAsync(file, "hello");
        var missing = Path.Combine(env.Workspace, "nope.txt");

        var response = await client.PostAsJsonAsync("/api/files/stat", new { paths = new[] { file, missing } });
        var body = await response.Content.ReadFromJsonAsync<JsonElement>();

        var files = body.GetProperty("files");
        Assert.Equal(2, files.GetArrayLength());
        Assert.True(files[0].GetProperty("exists").GetBoolean());
        Assert.Equal(5, files[0].GetProperty("size").GetInt64());
        Assert.False(files[1].GetProperty("exists").GetBoolean());
        Assert.Equal(0, files[1].GetProperty("size").GetInt64());
    }
}
