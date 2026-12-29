using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;

namespace HomeManager.Api.IntegrationTests;

[Collection("Api")]
public sealed class HomeIsolationAndInventoryTests(ApiFixture fixture)
{
    [Fact]
    public async Task ShoppingBatch_CopiesEditedRowsOnceAndLeavesStockAndSourceIntact()
    {
        var account = await CreateUserAndHome("shopping-copy");
        var outsider = await CreateUserAndHome("shopping-copy-outsider");
        var root = $"/api/homes/{account.HomeId}";
        var product = await ReadShoppingResult(await Send(account.Token, HttpMethod.Post, $"{root}/products",
            new { name = "Leche", quantity = 5, unit = "L", minimumQuantity = 2 }));
        var productId = product.GetProperty("id").GetGuid();
        var list = await ReadShoppingResult(await Send(account.Token, HttpMethod.Post, $"{root}/shopping-lists", new { name = "Original" }));
        var sourceId = list.GetProperty("id").GetGuid();
        var first = await ReadShoppingResult(await Send(account.Token, HttpMethod.Post, $"{root}/shopping-lists/{sourceId}/items",
            new { name = "Leche", quantity = 1, unit = "L", productId }));
        var itemId = first.GetProperty("id").GetGuid();
        (await Send(account.Token, HttpMethod.Post, $"{root}/shopping-lists/{sourceId}/items",
            new { name = "Pan", quantity = 2, unit = "unidad" })).EnsureSuccessStatusCode();
        (await Send(account.Token, HttpMethod.Patch, $"{root}/shopping-lists/{sourceId}/items/{itemId}",
            new { isPurchased = true, actualPrice = 2.5m })).EnsureSuccessStatusCode();

        var body = new { name = "Copia revisada", idempotencyKey = "weekly-copy", sourceListId = sourceId, items = new[] { new { id = itemId, quantity = 3.5m } } };
        var batch = $"{root}/shopping-lists/batch";
        Assert.Equal(HttpStatusCode.Forbidden, (await Send(outsider.Token, HttpMethod.Post, batch, body)).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await Send(outsider.Token, HttpMethod.Post, $"/api/homes/{outsider.HomeId}/shopping-lists/batch", body)).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await Send(account.Token, HttpMethod.Post, batch,
            new { name = "No guardar a medias", idempotencyKey = "bad-copy", sourceListId = sourceId, items = new[] { new { id = itemId, quantity = 1m }, new { id = Guid.NewGuid(), quantity = 2m } } })).StatusCode);
        var results = await Task.WhenAll(Send(account.Token, HttpMethod.Post, batch, body), Send(account.Token, HttpMethod.Post, batch, body));
        var copyId = (await ReadShoppingResult(results[0])).GetProperty("id").GetGuid();
        Assert.Equal(copyId, (await ReadShoppingResult(results[1])).GetProperty("id").GetGuid());
        var all = await ReadShoppingResult(await Send(account.Token, HttpMethod.Get, $"{root}/shopping-lists"));
        Assert.Equal(2, all.GetArrayLength());
        var original = Assert.Single(all.EnumerateArray(), entry => entry.GetProperty("id").GetGuid() == sourceId);
        Assert.Equal(2, original.GetProperty("items").GetArrayLength());
        var copy = Assert.Single(all.EnumerateArray(), entry => entry.GetProperty("id").GetGuid() == copyId);
        var item = Assert.Single(copy.GetProperty("items").EnumerateArray());
        Assert.Equal(3.5m, item.GetProperty("quantity").GetDecimal());
        Assert.Equal(productId, item.GetProperty("productId").GetGuid());
        Assert.False(item.GetProperty("isPurchased").GetBoolean());
        Assert.False(item.GetProperty("isReceived").GetBoolean());
        Assert.Equal(JsonValueKind.Null, item.GetProperty("actualPrice").ValueKind);
        var inventory = await ReadShoppingResult(await Send(account.Token, HttpMethod.Get, $"{root}/products"));
        Assert.Equal(5m, Assert.Single(inventory.EnumerateArray()).GetProperty("quantity").GetDecimal());
    }

    [Fact]
    public async Task MealBaseRecipe_ReusesTheSavedRecipeWithinTheHome()
    {
        var account = await CreateUserAndHome("meal-template");
        var root = $"/api/homes/{account.HomeId}";
        var meal = new
        {
            title = "Tortilla de patatas", mealType = "Dinner", plannedFor = "2026-12-29",
            baseRecipe = new
            {
                name = "Tortilla de patatas", servings = 2, preparationMinutes = 35, description = "Cuajar la tortilla.",
                ingredients = new[] { new { name = "Patatas", quantity = 400, unit = "g" }, new { name = "Huevos", quantity = 4, unit = "unidad" } },
            },
        };
        var first = await ReadShoppingResult(await Send(account.Token, HttpMethod.Post, $"{root}/meals", meal));
        var second = await ReadShoppingResult(await Send(account.Token, HttpMethod.Post, $"{root}/meals", meal));
        var recipeId = first.GetProperty("recipeId").GetGuid();
        Assert.Equal(recipeId, second.GetProperty("recipeId").GetGuid());
        var recipes = await ReadShoppingResult(await Send(account.Token, HttpMethod.Get, $"{root}/recipes"));
        var recipe = Assert.Single(recipes.EnumerateArray());
        Assert.Equal(recipeId, recipe.GetProperty("id").GetGuid());
        Assert.Equal(2, recipe.GetProperty("servings").GetInt32());
        Assert.Equal(2, recipe.GetProperty("ingredients").GetArrayLength());
    }

    private static async Task<JsonElement> ReadShoppingResult(HttpResponseMessage response)
    {
        response.EnsureSuccessStatusCode();
        return await response.Content.ReadFromJsonAsync<JsonElement>();
    }

    [Fact]
    public async Task Products_AreIsolatedBetweenHomes()
    {
        var first = await CreateUserAndHome("isolation-a");
        var second = await CreateUserAndHome("isolation-b");
        await Send(first.Token, HttpMethod.Post, $"/api/homes/{first.HomeId}/products", new
        {
            name = "Producto privado", quantity = 1, unit = "unidad", minimumQuantity = 0
        });

        var forbidden = await Send(second.Token, HttpMethod.Get, $"/api/homes/{first.HomeId}/products");
        var ownProducts = await Send(first.Token, HttpMethod.Get, $"/api/homes/{first.HomeId}/products");

        Assert.Equal(HttpStatusCode.Forbidden, forbidden.StatusCode);
        ownProducts.EnsureSuccessStatusCode();
        var items = await ownProducts.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Single(items.EnumerateArray());
    }

    [Fact]
    public async Task InventoryMovement_WithSameIdempotencyKey_IsAppliedOnce()
    {
        var account = await CreateUserAndHome("idempotency");
        var productResponse = await Send(account.Token, HttpMethod.Post, $"/api/homes/{account.HomeId}/products", new
        {
            name = "Arroz", quantity = 0, unit = "kg", minimumQuantity = 0
        });
        var product = await productResponse.Content.ReadFromJsonAsync<JsonElement>();
        var productId = product.GetProperty("id").GetGuid();
        var body = new { quantityDelta = 1, reason = "Test", idempotencyKey = $"test-{Guid.NewGuid():N}" };

        var first = await Send(account.Token, HttpMethod.Post, $"/api/homes/{account.HomeId}/products/{productId}/movements", body);
        var repeated = await Send(account.Token, HttpMethod.Post, $"/api/homes/{account.HomeId}/products/{productId}/movements", body);
        var products = await Send(account.Token, HttpMethod.Get, $"/api/homes/{account.HomeId}/products");
        var items = await products.Content.ReadFromJsonAsync<JsonElement>();

        Assert.Equal(HttpStatusCode.Created, first.StatusCode);
        Assert.Equal(HttpStatusCode.OK, repeated.StatusCode);
        Assert.Equal(1m, items.EnumerateArray().Single().GetProperty("quantity").GetDecimal());
    }

    [Fact]
    public async Task Inventory_ProtectsTrackedStockAndAllowsDecimalLotWithdrawal()
    {
        var account = await CreateUserAndHome("tracked-stock");
        var outsider = await CreateUserAndHome("tracked-outsider");
        var inventory = $"/api/homes/{account.HomeId}/products";
        var created = await Send(account.Token, HttpMethod.Post, inventory, new
        {
            name = "Harina", quantity = 0.25m, unit = "kg", minimumQuantity = 0m
        });
        created.EnsureSuccessStatusCode();
        var productId = (await created.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();
        var path = $"{inventory}/{productId}";
        var edit = new { name = "Harina integral", location = "Despensa", minimumQuantity = 0.5m, category = "Alimentación" };
        Assert.Equal(HttpStatusCode.Forbidden, (await Send(outsider.Token, HttpMethod.Put, path, edit)).StatusCode);
        (await Send(account.Token, HttpMethod.Put, path, edit)).EnsureSuccessStatusCode();
        var batch = await Send(account.Token, HttpMethod.Post, $"{path}/batches", new
        {
            quantity = 1m, expiresOn = "2027-01-15", idempotencyKey = "lot-entry"
        });
        batch.EnsureSuccessStatusCode();
        var batchId = (await batch.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();
        var manual = await Send(account.Token, HttpMethod.Post, $"{path}/movements",
            new { quantityDelta = -0.5m, reason = "ManualAdjustment", idempotencyKey = "manual" });
        Assert.Equal(HttpStatusCode.BadRequest, manual.StatusCode);

        var withdrawal = new { quantity = 0.5m, idempotencyKey = "lot-withdrawal" };
        for (var attempt = 0; attempt < 2; attempt++)
            (await Send(account.Token, HttpMethod.Post, $"{path}/batches/{batchId}/consume", withdrawal)).EnsureSuccessStatusCode();
        var products = await Send(account.Token, HttpMethod.Get, inventory);
        var stored = Assert.Single((await products.Content.ReadFromJsonAsync<JsonElement>()).EnumerateArray());
        Assert.Equal("Harina integral", stored.GetProperty("name").GetString());
        Assert.Equal("Despensa", stored.GetProperty("location").GetString());
        Assert.Equal(0.5m, stored.GetProperty("minimumQuantity").GetDecimal());
        Assert.Equal(0.75m, stored.GetProperty("quantity").GetDecimal());

        var automatic = new { quantityDelta = -0.5m, reason = "ManualAdjustment", idempotencyKey = "automatic", useBatches = true };
        (await Send(account.Token, HttpMethod.Post, $"{path}/movements", automatic)).EnsureSuccessStatusCode();
        (await Send(account.Token, HttpMethod.Post, $"{path}/movements", automatic)).EnsureSuccessStatusCode();
        var lots = await Send(account.Token, HttpMethod.Get, $"{path}/batches");
        var remaining = Assert.Single((await lots.Content.ReadFromJsonAsync<JsonElement>()).EnumerateArray());
        Assert.Equal(0.25m, remaining.GetProperty("quantity").GetDecimal());
        var list = await Send(account.Token, HttpMethod.Post, $"/api/homes/{account.HomeId}/shopping-lists", new { name = "Compra de prueba" });
        var listId = (await list.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();
        (await Send(account.Token, HttpMethod.Post, $"/api/homes/{account.HomeId}/shopping-lists/{listId}/items",
            new { name = "Harina integral", quantity = 1, unit = "kg", productId })).EnsureSuccessStatusCode();
        Assert.Equal(HttpStatusCode.Forbidden, (await Send(outsider.Token, HttpMethod.Delete, path)).StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, (await Send(account.Token, HttpMethod.Delete, path)).StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, (await Send(account.Token, HttpMethod.Delete, path)).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await Send(account.Token, HttpMethod.Get, $"{path}/batches")).StatusCode);
        var lists = await Send(account.Token, HttpMethod.Get, $"/api/homes/{account.HomeId}/shopping-lists");
        var preserved = Assert.Single((await lists.Content.ReadFromJsonAsync<JsonElement>()).EnumerateArray());
        var item = Assert.Single(preserved.GetProperty("items").EnumerateArray());
        Assert.Equal("Harina integral", item.GetProperty("name").GetString());
        Assert.Equal(JsonValueKind.Null, item.GetProperty("productId").ValueKind);
    }

    [Fact]
    public async Task ConcurrentWithdrawals_DoNotCreateNegativeStock()
    {
        var account = await CreateUserAndHome("concurrency");
        var productResponse = await Send(account.Token, HttpMethod.Post, $"/api/homes/{account.HomeId}/products", new
        {
            name = "Leche", quantity = 1, unit = "unidad", minimumQuantity = 0
        });
        var product = await productResponse.Content.ReadFromJsonAsync<JsonElement>();
        var productId = product.GetProperty("id").GetGuid();
        var path = $"/api/homes/{account.HomeId}/products/{productId}/movements";

        var responses = await Task.WhenAll(
            Send(account.Token, HttpMethod.Post, path, new { quantityDelta = -1, reason = "Test", idempotencyKey = $"a-{Guid.NewGuid():N}" }),
            Send(account.Token, HttpMethod.Post, path, new { quantityDelta = -1, reason = "Test", idempotencyKey = $"b-{Guid.NewGuid():N}" }));
        var products = await Send(account.Token, HttpMethod.Get, $"/api/homes/{account.HomeId}/products");
        var items = await products.Content.ReadFromJsonAsync<JsonElement>();

        Assert.Single(responses, response => response.IsSuccessStatusCode);
        Assert.DoesNotContain(responses, response => response.StatusCode == HttpStatusCode.InternalServerError);
        Assert.Equal(0m, items.EnumerateArray().Single().GetProperty("quantity").GetDecimal());
    }

    private async Task<(string Token, Guid HomeId)> CreateUserAndHome(string prefix)
    {
        var unique = Guid.NewGuid().ToString("N");
        var email = $"{prefix}-{unique}@example.test";
        const string password = "Integration-test-123!";
        (await fixture.Client.PostAsJsonAsync("/api/auth/register", new { name = prefix, email, password })).EnsureSuccessStatusCode();
        var loginResponse = await fixture.Client.PostAsJsonAsync("/api/auth/login", new { email, password });
        loginResponse.EnsureSuccessStatusCode();
        var login = await loginResponse.Content.ReadFromJsonAsync<JsonElement>();
        var token = login.GetProperty("accessToken").GetString()!;
        var homeResponse = await Send(token, HttpMethod.Post, "/api/homes", new { name = prefix, timeZone = "Europe/Madrid" });
        homeResponse.EnsureSuccessStatusCode();
        var home = await homeResponse.Content.ReadFromJsonAsync<JsonElement>();
        return (token, home.GetProperty("id").GetGuid());
    }

    private async Task<HttpResponseMessage> Send(string token, HttpMethod method, string path, object? body = null)
    {
        using var request = new HttpRequestMessage(method, path);
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
        if (body is not null) request.Content = JsonContent.Create(body);
        return await fixture.Client.SendAsync(request);
    }
}
