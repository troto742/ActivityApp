using System.Net;
using System.Net.Http.Json;
using System.Text.Json;

namespace HomeManager.Api.IntegrationTests;

[Collection("Api")]
public sealed class SecurityAndObservabilityTests(ApiFixture fixture)
{
    [Fact]
    public async Task HealthEndpoints_ReportProcessAndDatabaseReadiness()
    {
        var live = await fixture.Client.GetAsync("/health/live");
        var ready = await fixture.Client.GetAsync("/health/ready");

        Assert.Equal(HttpStatusCode.OK, live.StatusCode);
        Assert.Equal(HttpStatusCode.OK, ready.StatusCode);
        Assert.Equal("live", (await live.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("status").GetString());
        Assert.Equal("ready", (await ready.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("status").GetString());
    }

    [Fact]
    public async Task Responses_IncludeDefensiveAndCorrelationHeaders()
    {
        using var request = new HttpRequestMessage(HttpMethod.Get, "/health/live");
        request.Headers.Add("X-Correlation-ID", "security-test-123");

        var response = await fixture.Client.SendAsync(request);

        Assert.Equal("security-test-123", response.Headers.GetValues("X-Correlation-ID").Single());
        Assert.Equal("nosniff", response.Headers.GetValues("X-Content-Type-Options").Single());
        Assert.Equal("DENY", response.Headers.GetValues("X-Frame-Options").Single());
        Assert.Equal("no-referrer", response.Headers.GetValues("Referrer-Policy").Single());
    }

    [Fact]
    public async Task InvalidCorrelationId_IsReplaced()
    {
        var invalidId = new string('a', 65);
        using var request = new HttpRequestMessage(HttpMethod.Get, "/health/live");
        request.Headers.Add("X-Correlation-ID", invalidId);

        var response = await fixture.Client.SendAsync(request);
        var actualId = response.Headers.GetValues("X-Correlation-ID").Single();

        Assert.NotEqual(invalidId, actualId);
        Assert.Matches("^[a-f0-9]{32}$", actualId);
    }

    [Fact]
    public async Task Cors_AllowsExpoOnAnyLoopbackDevelopmentPort()
    {
        using var request = new HttpRequestMessage(HttpMethod.Options, "/api/homes");
        request.Headers.Add("Origin", "http://localhost:8082");
        request.Headers.Add("Access-Control-Request-Method", "GET");

        var response = await fixture.Client.SendAsync(request);

        Assert.Equal(HttpStatusCode.NoContent, response.StatusCode);
        Assert.Equal(
            "http://localhost:8082",
            response.Headers.GetValues("Access-Control-Allow-Origin").Single());
    }

    [Theory]
    [InlineData("", "persona@example.com", "contraseña-segura")]
    [InlineData("Persona", "correo-no-valido", "contraseña-segura")]
    [InlineData("Persona", "persona@example.com", "corta")]
    public async Task Registration_RejectsInvalidCredentials(string name, string email, string password)
    {
        var response = await fixture.Client.PostAsJsonAsync("/api/auth/register", new { name, email, password });

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
    }

    [Fact]
    public async Task AuthenticationRateLimit_ReturnsTooManyRequests()
    {
        await using var factory = fixture.CreateFactory(new Dictionary<string, string?>
        {
            ["Security:AuthPermitLimit"] = "2"
        });
        using var client = factory.CreateClient();

        var first = await client.PostAsJsonAsync("/api/auth/login", new { email = "nobody@example.com", password = "incorrecta" });
        var second = await client.PostAsJsonAsync("/api/auth/login", new { email = "nobody@example.com", password = "incorrecta" });
        var third = await client.PostAsJsonAsync("/api/auth/login", new { email = "nobody@example.com", password = "incorrecta" });

        Assert.Equal(HttpStatusCode.Unauthorized, first.StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, second.StatusCode);
        Assert.Equal(HttpStatusCode.TooManyRequests, third.StatusCode);
    }
}
