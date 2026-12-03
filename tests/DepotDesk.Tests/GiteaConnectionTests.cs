using System.Net;
using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using DepotDesk.Core;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Server.Kestrel.Core;
using Microsoft.Extensions.Logging;
using Xunit;

namespace DepotDesk.Tests;

/// <summary>
/// 内网 Gitea 常见连接问题：地址没写协议、HTTPS 证书不受信任。
/// 证书一律走系统信任链，自签名证书会被拒绝（v1.0.0 起不再提供跳过开关）。
/// </summary>
public class GiteaConnectionTests
{
    private static X509Certificate2 CreateSelfSignedCertificate()
    {
        using var rsa = RSA.Create(2048);
        var request = new CertificateRequest("CN=127.0.0.1", rsa, HashAlgorithmName.SHA256,
            RSASignaturePadding.Pkcs1);
        var san = new SubjectAlternativeNameBuilder();
        san.AddIpAddress(IPAddress.Loopback);
        request.CertificateExtensions.Add(san.Build());
        var certificate = request.CreateSelfSigned(DateTimeOffset.UtcNow.AddDays(-1),
            DateTimeOffset.UtcNow.AddDays(1));
        return new X509Certificate2(certificate.Export(X509ContentType.Pfx));
    }

    private static async Task<(WebApplication App, string Url)> StartAsync(bool https)
    {
        var builder = WebApplication.CreateBuilder();
        builder.Logging.ClearProviders();
        builder.WebHost.ConfigureKestrel(options =>
        {
            options.Listen(IPAddress.Loopback, 0, listen =>
            {
                if (https) listen.UseHttps(CreateSelfSignedCertificate());
            });
        });

        var app = builder.Build();
        app.MapGet("/api/v1/version", () => Results.Json(new { version = "1.22.3" }));
        app.MapGet("/api/v1/user", (HttpRequest request) => request.Headers.Authorization.Count == 0
            ? Results.StatusCode(401)
            : Results.Json(new { login = "tls-demo", full_name = "TLS Demo" }));
        await app.StartAsync();
        return (app, app.Urls.First());
    }

    [Fact]
    public async Task SelfSignedCertificate_IsRejectedWithTrustedCertHint()
    {
        var (app, url) = await StartAsync(https: true);
        try
        {
            using var client = new GiteaClient();

            var rejected = await client.TestAsync(url, "tls-demo", "secret", "password");
            Assert.False(rejected.Ok);
            Assert.Contains("证书", rejected.Error, StringComparison.Ordinal);
        }
        finally
        {
            await app.StopAsync();
            await app.DisposeAsync();
        }
    }

    [Fact]
    public async Task MissingScheme_FallsBackFromHttpsToHttp()
    {
        var (app, url) = await StartAsync(https: false);
        try
        {
            using var client = new GiteaClient();
            var hostAndPort = url.Replace("http://", "", StringComparison.Ordinal);

            var result = await client.TestAsync(hostAndPort, "demo", "secret", "password");

            Assert.True(result.Ok, result.Error);
            Assert.StartsWith("http://", result.Url, StringComparison.Ordinal);
            Assert.Equal("1.22.3", result.Version);
        }
        finally
        {
            await app.StopAsync();
            await app.DisposeAsync();
        }
    }

    [Fact]
    public async Task ExplicitHttpsAgainstPlainHttp_ExplainsHowToFix()
    {
        var (app, url) = await StartAsync(https: false);
        try
        {
            using var client = new GiteaClient();
            var httpsUrl = url.Replace("http://", "https://", StringComparison.Ordinal);

            var result = await client.TestAsync(httpsUrl, "demo", "secret", "password");

            Assert.False(result.Ok);
            Assert.Contains("http://", result.Error, StringComparison.Ordinal);
        }
        finally
        {
            await app.StopAsync();
            await app.DisposeAsync();
        }
    }

    [Fact]
    public async Task WrongCredentials_FailsWithAccountHint()
    {
        var (app, url) = await StartAsync(https: false);
        try
        {
            using var client = new GiteaClient();

            // 测试服务器对任何带 Authorization 的请求都放行；这里用没有凭证的调用触发 401。
            var result = await client.TestAsync(url, "demo", "", "password");

            Assert.False(result.Ok);
            Assert.Contains("账号、密码或访问令牌不正确", result.Error, StringComparison.Ordinal);
        }
        finally
        {
            await app.StopAsync();
            await app.DisposeAsync();
        }
    }
}
