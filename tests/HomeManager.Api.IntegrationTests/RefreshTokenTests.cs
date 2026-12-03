using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;

namespace HomeManager.Api.IntegrationTests;

[Collection("Api")]
public sealed class RefreshTokenTests(ApiFixture fixture)
{
    [Fact]
    public async Task Refresh_RotatesToken_AndReuseRevokesTheFamily()
    {
        var session = await RegisterAndLogin("refresh-rotation");

        var rotation = await fixture.Client.PostAsJsonAsync(
            "/api/auth/refresh", new { refreshToken = session.RefreshToken });
        Assert.Equal(HttpStatusCode.OK, rotation.StatusCode);
        var rotated = await rotation.Content.ReadFromJsonAsync<JsonElement>();
        var nextRefreshToken = rotated.GetProperty("refreshToken").GetString()!;
        var nextAccessToken = rotated.GetProperty("accessToken").GetString()!;
        Assert.NotEqual(session.RefreshToken, nextRefreshToken);

        using var homesRequest = new HttpRequestMessage(HttpMethod.Get, "/api/homes");
        homesRequest.Headers.Authorization = new AuthenticationHeaderValue("Bearer", nextAccessToken);
        Assert.Equal(HttpStatusCode.OK, (await fixture.Client.SendAsync(homesRequest)).StatusCode);

        var reused = await fixture.Client.PostAsJsonAsync(
            "/api/auth/refresh", new { refreshToken = session.RefreshToken });
        Assert.Equal(HttpStatusCode.Unauthorized, reused.StatusCode);

        var revokedFamily = await fixture.Client.PostAsJsonAsync(
            "/api/auth/refresh", new { refreshToken = nextRefreshToken });
        Assert.Equal(HttpStatusCode.Unauthorized, revokedFamily.StatusCode);
    }

    [Fact]
    public async Task Logout_RevokesRefreshToken()
    {
        var session = await RegisterAndLogin("refresh-logout");

        var logout = await fixture.Client.PostAsJsonAsync(
            "/api/auth/logout", new { refreshToken = session.RefreshToken });
        Assert.Equal(HttpStatusCode.NoContent, logout.StatusCode);

        var refresh = await fixture.Client.PostAsJsonAsync(
            "/api/auth/refresh", new { refreshToken = session.RefreshToken });
        Assert.Equal(HttpStatusCode.Unauthorized, refresh.StatusCode);
    }

    private async Task<Session> RegisterAndLogin(string prefix)
    {
        var suffix = Guid.NewGuid().ToString("N");
        var email = $"{prefix}-{suffix}@example.com";
        const string password = "contraseña-segura";
        var registration = await fixture.Client.PostAsJsonAsync(
            "/api/auth/register", new { name = prefix, email, password });
        registration.EnsureSuccessStatusCode();

        var login = await fixture.Client.PostAsJsonAsync(
            "/api/auth/login", new { email, password });
        login.EnsureSuccessStatusCode();
        var body = await login.Content.ReadFromJsonAsync<JsonElement>();
        return new Session(
            body.GetProperty("accessToken").GetString()!,
            body.GetProperty("refreshToken").GetString()!);
    }

    private sealed record Session(string AccessToken, string RefreshToken);
}
