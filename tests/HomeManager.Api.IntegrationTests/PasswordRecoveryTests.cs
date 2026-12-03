using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;

namespace HomeManager.Api.IntegrationTests;

[Collection("Api")]
public sealed class PasswordRecoveryTests(ApiFixture fixture)
{
    [Fact]
    public async Task PasswordRecovery_IsSingleUse_AndRevokesExistingSessions()
    {
        var account = await RegisterAndLogin();
        var unknown = await fixture.Client.PostAsJsonAsync(
            "/api/auth/password-reset/request",
            new { email = $"unknown-{Guid.NewGuid():N}@example.test" });
        Assert.Equal(HttpStatusCode.Accepted, unknown.StatusCode);

        var firstRequest = await RequestReset(account.Email);
        var firstToken = firstRequest.GetProperty("developmentToken").GetString()!;
        var secondRequest = await RequestReset(account.Email);
        var secondToken = secondRequest.GetProperty("developmentToken").GetString()!;
        Assert.NotEqual(firstToken, secondToken);

        var rawTokenStored = await fixture.QueryDatabase(db =>
            db.PasswordResetTokens.AnyAsync(x => x.TokenHash == secondToken));
        Assert.False(rawTokenStored);

        var superseded = await Confirm(firstToken, "Nueva-contraseña-456!");
        Assert.Equal(HttpStatusCode.BadRequest, superseded.StatusCode);
        var tooShort = await Confirm(secondToken, "corta");
        Assert.Equal(HttpStatusCode.BadRequest, tooShort.StatusCode);

        const string nextPassword = "Nueva-contraseña-456!";
        var confirmed = await Confirm(secondToken, nextPassword);
        Assert.Equal(HttpStatusCode.NoContent, confirmed.StatusCode);

        Assert.Equal(
            HttpStatusCode.BadRequest,
            (await Confirm(secondToken, nextPassword)).StatusCode);
        Assert.Equal(
            HttpStatusCode.Unauthorized,
            (await SendAuthorized(account.AccessToken, "/api/account")).StatusCode);
        Assert.Equal(
            HttpStatusCode.Unauthorized,
            (await fixture.Client.PostAsJsonAsync(
                "/api/auth/refresh", new { refreshToken = account.RefreshToken })).StatusCode);
        Assert.Equal(
            HttpStatusCode.Unauthorized,
            (await Login(account.Email, account.Password)).StatusCode);
        Assert.Equal(
            HttpStatusCode.OK,
            (await Login(account.Email, nextPassword)).StatusCode);
    }

    private async Task<Account> RegisterAndLogin()
    {
        var email = $"password-recovery-{Guid.NewGuid():N}@example.test";
        const string password = "Integration-test-123!";
        (await fixture.Client.PostAsJsonAsync(
            "/api/auth/register", new { name = "Recovery", email, password })).EnsureSuccessStatusCode();
        var login = await Login(email, password);
        login.EnsureSuccessStatusCode();
        var body = await login.Content.ReadFromJsonAsync<JsonElement>();
        return new Account(
            email,
            password,
            body.GetProperty("accessToken").GetString()!,
            body.GetProperty("refreshToken").GetString()!);
    }

    private async Task<JsonElement> RequestReset(string email)
    {
        var response = await fixture.Client.PostAsJsonAsync(
            "/api/auth/password-reset/request", new { email });
        Assert.Equal(HttpStatusCode.Accepted, response.StatusCode);
        return await response.Content.ReadFromJsonAsync<JsonElement>();
    }

    private Task<HttpResponseMessage> Confirm(string token, string newPassword) =>
        fixture.Client.PostAsJsonAsync(
            "/api/auth/password-reset/confirm", new { token, newPassword });

    private Task<HttpResponseMessage> Login(string email, string password) =>
        fixture.Client.PostAsJsonAsync("/api/auth/login", new { email, password });

    private async Task<HttpResponseMessage> SendAuthorized(string token, string path)
    {
        using var request = new HttpRequestMessage(HttpMethod.Get, path);
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
        return await fixture.Client.SendAsync(request);
    }

    private sealed record Account(
        string Email,
        string Password,
        string AccessToken,
        string RefreshToken);
}
