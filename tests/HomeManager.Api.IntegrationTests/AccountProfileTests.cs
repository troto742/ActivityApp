using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;

namespace HomeManager.Api.IntegrationTests;

[Collection("Api")]
public sealed class AccountProfileTests(ApiFixture fixture)
{
    [Fact]
    public async Task Profile_UpdateRequiresPassword_AndRejectsDuplicateEmail()
    {
        var account = await RegisterAndLogin("profile-owner");
        var other = await RegisterAndLogin("profile-other");
        var nextEmail = $"updated-{Guid.NewGuid():N}@example.test";

        var rejected = await Send(account.AccessToken, HttpMethod.Put, "/api/account", new
        {
            name = "Nombre actualizado",
            email = nextEmail,
            currentPassword = "incorrecta"
        });
        Assert.Equal(HttpStatusCode.BadRequest, rejected.StatusCode);

        var duplicate = await Send(account.AccessToken, HttpMethod.Put, "/api/account", new
        {
            name = "Nombre actualizado",
            email = other.Email,
            currentPassword = account.Password
        });
        Assert.Equal(HttpStatusCode.Conflict, duplicate.StatusCode);

        var updated = await Send(account.AccessToken, HttpMethod.Put, "/api/account", new
        {
            name = "Nombre actualizado",
            email = nextEmail,
            currentPassword = account.Password
        });
        Assert.Equal(HttpStatusCode.OK, updated.StatusCode);
        var profile = await updated.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("Nombre actualizado", profile.GetProperty("name").GetString());
        Assert.Equal(nextEmail, profile.GetProperty("email").GetString());

        Assert.Equal(
            HttpStatusCode.Unauthorized,
            (await Login(account.Email, account.Password)).StatusCode);
        Assert.Equal(
            HttpStatusCode.OK,
            (await Login(nextEmail, account.Password)).StatusCode);
    }

    [Fact]
    public async Task PasswordChange_RevokesAccessAndRefreshTokens()
    {
        var account = await RegisterAndLogin("password-change");
        const string nextPassword = "Nueva-contraseña-segura-456!";

        var changed = await Send(account.AccessToken, HttpMethod.Put, "/api/account/password", new
        {
            currentPassword = account.Password,
            newPassword = nextPassword
        });
        Assert.Equal(HttpStatusCode.NoContent, changed.StatusCode);

        Assert.Equal(
            HttpStatusCode.Unauthorized,
            (await Send(account.AccessToken, HttpMethod.Get, "/api/account")).StatusCode);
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

    private async Task<Account> RegisterAndLogin(string prefix)
    {
        var email = $"{prefix}-{Guid.NewGuid():N}@example.test";
        const string password = "Integration-test-123!";
        var registration = await fixture.Client.PostAsJsonAsync(
            "/api/auth/register", new { name = prefix, email, password });
        registration.EnsureSuccessStatusCode();
        var login = await Login(email, password);
        login.EnsureSuccessStatusCode();
        var body = await login.Content.ReadFromJsonAsync<JsonElement>();
        return new Account(
            email,
            password,
            body.GetProperty("accessToken").GetString()!,
            body.GetProperty("refreshToken").GetString()!);
    }

    private Task<HttpResponseMessage> Login(string email, string password) =>
        fixture.Client.PostAsJsonAsync("/api/auth/login", new { email, password });

    private async Task<HttpResponseMessage> Send(
        string token,
        HttpMethod method,
        string path,
        object? body = null)
    {
        using var request = new HttpRequestMessage(method, path);
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
        if (body is not null) request.Content = JsonContent.Create(body);
        return await fixture.Client.SendAsync(request);
    }

    private sealed record Account(
        string Email,
        string Password,
        string AccessToken,
        string RefreshToken);
}
