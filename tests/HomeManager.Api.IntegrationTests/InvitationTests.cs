using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;

namespace HomeManager.Api.IntegrationTests;

[Collection("Api")]
public sealed class InvitationTests(ApiFixture fixture)
{
    [Fact]
    public async Task Invitation_IsReusableUntilAccepted_AndBoundToEmail()
    {
        var owner = await Register("invite-owner");
        var invited = await Register("invite-member");
        var outsider = await Register("invite-outsider");
        var homeId = await CreateHome(owner.Token);

        var invalid = await Send(owner.Token, HttpMethod.Post,
            $"/api/homes/{homeId}/invitations", new { email = "not-an-email" });
        Assert.Equal(HttpStatusCode.BadRequest, invalid.StatusCode);

        var first = await Send(owner.Token, HttpMethod.Post,
            $"/api/homes/{homeId}/invitations", new { email = invited.Email });
        first.EnsureSuccessStatusCode();
        var firstBody = await first.Content.ReadFromJsonAsync<JsonElement>();
        var token = firstBody.GetProperty("token").GetString()!;
        Assert.StartsWith("homemanager://invite?token=", firstBody.GetProperty("inviteUrl").GetString());

        var repeated = await Send(owner.Token, HttpMethod.Post,
            $"/api/homes/{homeId}/invitations", new { email = invited.Email });
        repeated.EnsureSuccessStatusCode();
        Assert.Equal(
            token,
            (await repeated.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("token").GetString());

        var wrongAccount = await Send(outsider.Token, HttpMethod.Post,
            $"/api/invitations/{token}/accept");
        Assert.Equal(HttpStatusCode.Forbidden, wrongAccount.StatusCode);

        var accepted = await Send(invited.Token, HttpMethod.Post,
            $"/api/invitations/{token}/accept");
        Assert.Equal(HttpStatusCode.OK, accepted.StatusCode);
        Assert.Equal(
            homeId,
            (await accepted.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("homeId").GetGuid());

        var reused = await Send(invited.Token, HttpMethod.Post,
            $"/api/invitations/{token}/accept");
        Assert.Equal(HttpStatusCode.NotFound, reused.StatusCode);

        var alreadyMember = await Send(owner.Token, HttpMethod.Post,
            $"/api/homes/{homeId}/invitations", new { email = invited.Email });
        Assert.Equal(HttpStatusCode.Conflict, alreadyMember.StatusCode);
    }

    private async Task<Account> Register(string prefix)
    {
        var email = $"{prefix}-{Guid.NewGuid():N}@example.test";
        const string password = "Integration-test-123!";
        (await fixture.Client.PostAsJsonAsync(
            "/api/auth/register", new { name = prefix, email, password })).EnsureSuccessStatusCode();
        var login = await fixture.Client.PostAsJsonAsync(
            "/api/auth/login", new { email, password });
        login.EnsureSuccessStatusCode();
        var body = await login.Content.ReadFromJsonAsync<JsonElement>();
        return new Account(body.GetProperty("accessToken").GetString()!, email);
    }

    private async Task<Guid> CreateHome(string token)
    {
        var response = await Send(token, HttpMethod.Post, "/api/homes", new
        {
            name = "Hogar con invitación",
            timeZone = "Europe/Madrid"
        });
        response.EnsureSuccessStatusCode();
        return (await response.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();
    }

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

    private sealed record Account(string Token, string Email);
}
