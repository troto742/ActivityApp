using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;

namespace HomeManager.Api.IntegrationTests;

[Collection("Api")]
public sealed class AccountDeletionTests(ApiFixture fixture)
{
    [Fact]
    public async Task DeleteAccount_RequiresPasswordAndDeletesExclusiveHome()
    {
        var account = await Register("delete-exclusive");
        var homeId = await CreateHome(account.Token, "Hogar que se elimina");
        var product = await Send(account.Token, HttpMethod.Post, $"/api/homes/{homeId}/products", new
        {
            name = "Producto", quantity = 1, unit = "unidad", minimumQuantity = 0
        });
        product.EnsureSuccessStatusCode();

        var rejected = await Send(account.Token, HttpMethod.Delete, "/api/account", new
        {
            password = "incorrecta", confirmation = "ELIMINAR MI CUENTA"
        });
        Assert.Equal(HttpStatusCode.BadRequest, rejected.StatusCode);

        var deleted = await Send(account.Token, HttpMethod.Delete, "/api/account", new
        {
            password = account.Password, confirmation = "ELIMINAR MI CUENTA"
        });
        Assert.Equal(HttpStatusCode.NoContent, deleted.StatusCode);

        var oldToken = await Send(account.Token, HttpMethod.Get, "/api/homes");
        Assert.Equal(HttpStatusCode.Unauthorized, oldToken.StatusCode);
        var login = await fixture.Client.PostAsJsonAsync("/api/auth/login", new
        {
            email = account.Email, password = account.Password
        });
        Assert.Equal(HttpStatusCode.Unauthorized, login.StatusCode);

        var state = await fixture.QueryDatabase(async db => new
        {
            UserExists = await db.Users.AnyAsync(x => x.Id == account.UserId),
            RefreshTokenExists = await db.RefreshTokens.AnyAsync(x => x.UserId == account.UserId),
            HomeExists = await db.Homes.AnyAsync(x => x.Id == homeId),
            ProductExists = await db.Products.AnyAsync(x => x.HomeId == homeId)
        });
        Assert.False(state.UserExists);
        Assert.False(state.RefreshTokenExists);
        Assert.False(state.HomeExists);
        Assert.False(state.ProductExists);
    }

    [Fact]
    public async Task DeleteAccount_PreservesSharedHomeAndPromotesAnotherMember()
    {
        var owner = await Register("delete-owner");
        var member = await Register("delete-member");
        var homeId = await CreateHome(owner.Token, "Hogar compartido");
        var invitation = await Send(owner.Token, HttpMethod.Post, $"/api/homes/{homeId}/invitations", new
        {
            email = member.Email
        });
        invitation.EnsureSuccessStatusCode();
        var token = (await invitation.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("token").GetString()!;
        (await Send(member.Token, HttpMethod.Post, $"/api/invitations/{token}/accept")).EnsureSuccessStatusCode();

        var deleted = await Send(owner.Token, HttpMethod.Delete, "/api/account", new
        {
            password = owner.Password, confirmation = "ELIMINAR MI CUENTA"
        });
        Assert.Equal(HttpStatusCode.NoContent, deleted.StatusCode);

        var homes = await Send(member.Token, HttpMethod.Get, "/api/homes");
        homes.EnsureSuccessStatusCode();
        var restoredHome = (await homes.Content.ReadFromJsonAsync<JsonElement>())
            .EnumerateArray().Single(x => x.GetProperty("id").GetGuid() == homeId);
        Assert.Equal("Admin", restoredHome.GetProperty("role").GetString());
    }

    private async Task<Account> Register(string name)
    {
        var unique = Guid.NewGuid().ToString("N");
        var email = $"{name}-{unique}@example.test";
        const string password = "Integration-test-123!";
        var created = await fixture.Client.PostAsJsonAsync("/api/auth/register", new { name, email, password });
        created.EnsureSuccessStatusCode();
        var createdUser = await created.Content.ReadFromJsonAsync<JsonElement>();
        var login = await fixture.Client.PostAsJsonAsync("/api/auth/login", new { email, password });
        login.EnsureSuccessStatusCode();
        var body = await login.Content.ReadFromJsonAsync<JsonElement>();
        return new Account(createdUser.GetProperty("id").GetGuid(), email, password, body.GetProperty("accessToken").GetString()!);
    }

    private async Task<Guid> CreateHome(string token, string name)
    {
        var response = await Send(token, HttpMethod.Post, "/api/homes", new { name, timeZone = "Europe/Madrid" });
        response.EnsureSuccessStatusCode();
        return (await response.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();
    }

    private async Task<HttpResponseMessage> Send(string token, HttpMethod method, string path, object? body = null)
    {
        using var request = new HttpRequestMessage(method, path);
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
        if (body is not null) request.Content = JsonContent.Create(body);
        return await fixture.Client.SendAsync(request);
    }

    private sealed record Account(Guid UserId, string Email, string Password, string Token);
}
