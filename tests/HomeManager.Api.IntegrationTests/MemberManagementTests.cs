using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;

namespace HomeManager.Api.IntegrationTests;

[Collection("Api")]
public sealed class MemberManagementTests(ApiFixture fixture)
{
    [Fact]
    public async Task AdminsManageRolesAndMembership_WithoutLeavingHomeUnmanaged()
    {
        var owner = await Register("role-owner");
        var member = await Register("role-member");
        var homeId = await CreateHome(owner.Token);
        await AddMember(homeId, owner, member);

        var forbidden = await Send(member.Token, HttpMethod.Put,
            $"/api/homes/{homeId}/members/{member.UserId}/role", new { role = "Admin" });
        Assert.Equal(HttpStatusCode.Forbidden, forbidden.StatusCode);

        var lastAdminRemoval = await Send(owner.Token, HttpMethod.Delete,
            $"/api/homes/{homeId}/members/{owner.UserId}");
        Assert.Equal(HttpStatusCode.Conflict, lastAdminRemoval.StatusCode);

        var promoted = await Send(owner.Token, HttpMethod.Put,
            $"/api/homes/{homeId}/members/{member.UserId}/role", new { role = "Admin" });
        Assert.Equal(HttpStatusCode.OK, promoted.StatusCode);

        var ownerDemoted = await Send(member.Token, HttpMethod.Put,
            $"/api/homes/{homeId}/members/{owner.UserId}/role", new { role = "Member" });
        Assert.Equal(HttpStatusCode.OK, ownerDemoted.StatusCode);

        var formerAdminDenied = await Send(owner.Token, HttpMethod.Put,
            $"/api/homes/{homeId}/members/{owner.UserId}/role", new { role = "Admin" });
        Assert.Equal(HttpStatusCode.Forbidden, formerAdminDenied.StatusCode);

        var removed = await Send(member.Token, HttpMethod.Delete,
            $"/api/homes/{homeId}/members/{owner.UserId}");
        Assert.Equal(HttpStatusCode.NoContent, removed.StatusCode);

        var removedMemberDenied = await Send(owner.Token, HttpMethod.Get,
            $"/api/homes/{homeId}/members");
        Assert.Equal(HttpStatusCode.Forbidden, removedMemberDenied.StatusCode);

        var remainingAdminProtected = await Send(member.Token, HttpMethod.Put,
            $"/api/homes/{homeId}/members/{member.UserId}/role", new { role = "Member" });
        Assert.Equal(HttpStatusCode.Conflict, remainingAdminProtected.StatusCode);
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
        return new Account(
            body.GetProperty("accessToken").GetString()!,
            body.GetProperty("user").GetProperty("id").GetGuid(),
            email);
    }

    private async Task<Guid> CreateHome(string token)
    {
        var response = await Send(token, HttpMethod.Post, "/api/homes", new
        {
            name = "Hogar con roles",
            timeZone = "Europe/Madrid"
        });
        response.EnsureSuccessStatusCode();
        return (await response.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();
    }

    private async Task AddMember(Guid homeId, Account owner, Account member)
    {
        var invitation = await Send(owner.Token, HttpMethod.Post,
            $"/api/homes/{homeId}/invitations", new { email = member.Email });
        invitation.EnsureSuccessStatusCode();
        var invitationToken = (await invitation.Content.ReadFromJsonAsync<JsonElement>())
            .GetProperty("token").GetString()!;
        (await Send(member.Token, HttpMethod.Post,
            $"/api/invitations/{invitationToken}/accept", new { })).EnsureSuccessStatusCode();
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

    private sealed record Account(string Token, Guid UserId, string Email);
}
