using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;

namespace HomeManager.Api.IntegrationTests;

[Collection("Api")]
public sealed class BudgetTests(ApiFixture fixture)
{
    [Fact]
    public async Task MonthlyBudget_SeparatesIncomeExpensesAndCalculatesSavings()
    {
        var owner = await Register("budget-summary");
        var homeId = await CreateHome(owner.Token, "Presupuesto");
        const string month = "2026-12";

        (await CreateEntry(owner.Token, homeId, "Income", "Nómina", "Nómina principal", 3000m, "2026-12-01")).EnsureSuccessStatusCode();
        (await CreateEntry(owner.Token, homeId, "Income", "Inversiones", "Dividendos", 150m, "2026-12-03")).EnsureSuccessStatusCode();
        (await CreateEntry(owner.Token, homeId, "Expense", "Vivienda", "Alquiler", 950m, "2026-12-05")).EnsureSuccessStatusCode();
        (await CreateEntry(owner.Token, homeId, "Expense", "Transporte", "Abono mensual", 50m, "2026-12-06")).EnsureSuccessStatusCode();

        var response = await Send(owner.Token, HttpMethod.Get, $"/api/homes/{homeId}/budget?month={month}");
        response.EnsureSuccessStatusCode();
        var budget = await response.Content.ReadFromJsonAsync<JsonElement>();

        Assert.Equal(3150m, budget.GetProperty("totalIncome").GetDecimal());
        Assert.Equal(1000m, budget.GetProperty("totalExpenses").GetDecimal());
        Assert.Equal(2150m, budget.GetProperty("savings").GetDecimal());
        Assert.Equal(4, budget.GetProperty("entries").GetArrayLength());
        Assert.Equal(2, budget.GetProperty("expenseCategories").GetArrayLength());
    }

    [Fact]
    public async Task BudgetEdit_MovesManualEntryAndRecalculatesTotals()
    {
        var owner = await Register("budget-edit");
        var outsider = await Register("budget-edit-outsider");
        var homeId = await CreateHome(owner.Token, "Presupuesto editable");
        var created = await CreateEntry(owner.Token, homeId, "Expense", "Vivienda", "Alquiler", 900m, "2026-12-05");
        created.EnsureSuccessStatusCode();
        var entryId = (await created.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();
        var path = $"/api/homes/{homeId}/budget/entries/{entryId}";
        var edit = new { type = "Expense", category = "Vivienda", description = "Alquiler actualizado", amount = 950m, occurredOn = "2027-01-05" };
        Assert.Equal(HttpStatusCode.Forbidden, (await SendJson(outsider.Token, HttpMethod.Put, path, edit)).StatusCode);
        (await SendJson(owner.Token, HttpMethod.Put, path, edit)).EnsureSuccessStatusCode();

        var december = await Send(owner.Token, HttpMethod.Get, $"/api/homes/{homeId}/budget?month=2026-12");
        var january = await Send(owner.Token, HttpMethod.Get, $"/api/homes/{homeId}/budget?month=2027-01");
        Assert.Empty((await december.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("entries").EnumerateArray());
        var updated = await january.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(950m, updated.GetProperty("totalExpenses").GetDecimal());
        Assert.Equal(entryId, Assert.Single(updated.GetProperty("entries").EnumerateArray()).GetProperty("id").GetGuid());
    }

    [Fact]
    public async Task PurchasedShoppingItem_CreatesAndRemovesLinkedExpense()
    {
        var owner = await Register("budget-shopping");
        var homeId = await CreateHome(owner.Token, "Compra vinculada");
        var listResponse = await SendJson(owner.Token, HttpMethod.Post, $"/api/homes/{homeId}/shopping-lists", new { name = "Compra semanal" });
        var listId = (await listResponse.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();
        var itemResponse = await SendJson(owner.Token, HttpMethod.Post, $"/api/homes/{homeId}/shopping-lists/{listId}/items", new { name = "Fruta", quantity = 1, unit = "kg" });
        var itemId = (await itemResponse.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();

        var purchased = await SendJson(owner.Token, HttpMethod.Patch, $"/api/homes/{homeId}/shopping-lists/{listId}/items/{itemId}", new { isPurchased = true, actualPrice = 24.75m, budgetCategory = "Alimentación y supermercado" });
        purchased.EnsureSuccessStatusCode();
        var month = DateTime.UtcNow.ToString("yyyy-MM");
        var budgetResponse = await Send(owner.Token, HttpMethod.Get, $"/api/homes/{homeId}/budget?month={month}");
        var budget = await budgetResponse.Content.ReadFromJsonAsync<JsonElement>();
        var linkedEntry = Assert.Single(budget.GetProperty("entries").EnumerateArray());
        Assert.Equal(24.75m, linkedEntry.GetProperty("amount").GetDecimal());
        Assert.Equal(itemId, linkedEntry.GetProperty("shoppingListItemId").GetGuid());
        var linkedEntryId = linkedEntry.GetProperty("id").GetGuid();
        var edit = await SendJson(owner.Token, HttpMethod.Put, $"/api/homes/{homeId}/budget/entries/{linkedEntryId}",
            new { type = "Expense", category = "Alimentación", description = "Fruta", amount = 10m, occurredOn = "2026-12-05" });
        Assert.Equal(HttpStatusCode.BadRequest, edit.StatusCode);

        var unpurchased = await SendJson(owner.Token, HttpMethod.Patch, $"/api/homes/{homeId}/shopping-lists/{listId}/items/{itemId}", new { isPurchased = false, actualPrice = (decimal?)null });
        unpurchased.EnsureSuccessStatusCode();
        var refreshed = await Send(owner.Token, HttpMethod.Get, $"/api/homes/{homeId}/budget?month={month}");
        Assert.Empty((await refreshed.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("entries").EnumerateArray());
    }

    [Fact]
    public async Task ReceivedPurchase_IsAddedToInventoryOnlyOnce()
    {
        var owner = await Register("shopping-inventory");
        var homeId = await CreateHome(owner.Token, "Compra e inventario");
        var listResponse = await SendJson(owner.Token, HttpMethod.Post, $"/api/homes/{homeId}/shopping-lists", new { name = "Compra del hogar" });
        var listId = (await listResponse.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();
        var itemResponse = await SendJson(owner.Token, HttpMethod.Post, $"/api/homes/{homeId}/shopping-lists/{listId}/items", new { name = "Papel de cocina", quantity = 3, unit = "rollos" });
        var itemId = (await itemResponse.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();
        var update = new { isPurchased = true, actualPrice = 6.50m, budgetCategory = "Hogar y mantenimiento", confirmReceipt = true };

        (await SendJson(owner.Token, HttpMethod.Patch, $"/api/homes/{homeId}/shopping-lists/{listId}/items/{itemId}", update)).EnsureSuccessStatusCode();
        (await SendJson(owner.Token, HttpMethod.Patch, $"/api/homes/{homeId}/shopping-lists/{listId}/items/{itemId}", update)).EnsureSuccessStatusCode();
        var editReceived = await SendJson(owner.Token, HttpMethod.Patch, $"/api/homes/{homeId}/shopping-lists/{listId}/items/{itemId}", new { isPurchased = true, actualPrice = 6.50m, name = "Otro producto", quantity = 1, unit = "unidad" });
        Assert.Equal(HttpStatusCode.BadRequest, editReceived.StatusCode);

        var productsResponse = await Send(owner.Token, HttpMethod.Get, $"/api/homes/{homeId}/products");
        productsResponse.EnsureSuccessStatusCode();
        var product = Assert.Single((await productsResponse.Content.ReadFromJsonAsync<JsonElement>()).EnumerateArray());
        Assert.Equal("Papel de cocina", product.GetProperty("name").GetString());
        Assert.Equal(3m, product.GetProperty("quantity").GetDecimal());
        var deletion = await Send(owner.Token, HttpMethod.Delete, $"/api/homes/{homeId}/shopping-lists/{listId}/items/{itemId}");
        Assert.Equal(HttpStatusCode.BadRequest, deletion.StatusCode);
        (await Send(owner.Token, HttpMethod.Delete, $"/api/homes/{homeId}/shopping-lists/{listId}")).EnsureSuccessStatusCode();
        var month = DateTime.UtcNow.ToString("yyyy-MM");
        var budgetResponse = await Send(owner.Token, HttpMethod.Get, $"/api/homes/{homeId}/budget?month={month}");
        var budgetEntry = Assert.Single((await budgetResponse.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("entries").EnumerateArray());
        Assert.Equal(JsonValueKind.Null, budgetEntry.GetProperty("shoppingListItemId").ValueKind);
    }

    [Fact]
    public async Task Budget_RejectsMembersFromAnotherHome()
    {
        var owner = await Register("budget-owner");
        var outsider = await Register("budget-outsider");
        var homeId = await CreateHome(owner.Token, "Presupuesto privado");
        await CreateHome(outsider.Token, "Otro hogar");

        var response = await Send(outsider.Token, HttpMethod.Get, $"/api/homes/{homeId}/budget?month=2026-12");

        Assert.Equal(HttpStatusCode.Forbidden, response.StatusCode);
    }

    [Fact]
    public async Task ShoppingList_AcceptsMultipleProducts()
    {
        var owner = await Register("shopping-multiple");
        var homeId = await CreateHome(owner.Token, "Lista completa");
        var listResponse = await SendJson(owner.Token, HttpMethod.Post, $"/api/homes/{homeId}/shopping-lists", new { name = "Compra mensual" });
        listResponse.EnsureSuccessStatusCode();
        var listId = (await listResponse.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();

        var firstItem = await SendJson(owner.Token, HttpMethod.Post, $"/api/homes/{homeId}/shopping-lists/{listId}/items", new { name = "Leche", quantity = 1, unit = "unidad" });
        firstItem.EnsureSuccessStatusCode();
        var firstItemId = (await firstItem.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();
        (await SendJson(owner.Token, HttpMethod.Post, $"/api/homes/{homeId}/shopping-lists/{listId}/items", new { name = "Pan", quantity = 2, unit = "unidad" })).EnsureSuccessStatusCode();

        var edited = await SendJson(owner.Token, HttpMethod.Patch, $"/api/homes/{homeId}/shopping-lists/{listId}/items/{firstItemId}", new { isPurchased = false, actualPrice = (decimal?)null, name = "Leche de avena", quantity = 3, unit = "litros" });
        edited.EnsureSuccessStatusCode();
        var editedItem = await edited.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("Leche de avena", editedItem.GetProperty("name").GetString());
        Assert.Equal(3m, editedItem.GetProperty("quantity").GetDecimal());
        Assert.Equal("litros", editedItem.GetProperty("unit").GetString());

        var response = await Send(owner.Token, HttpMethod.Get, $"/api/homes/{homeId}/shopping-lists");
        response.EnsureSuccessStatusCode();
        var lists = await response.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(2, lists[0].GetProperty("items").GetArrayLength());

        (await Send(owner.Token, HttpMethod.Delete, $"/api/homes/{homeId}/shopping-lists/{listId}/items/{firstItemId}")).EnsureSuccessStatusCode();
        var refreshed = await Send(owner.Token, HttpMethod.Get, $"/api/homes/{homeId}/shopping-lists");
        Assert.Single((await refreshed.Content.ReadFromJsonAsync<JsonElement>())[0].GetProperty("items").EnumerateArray());
        (await Send(owner.Token, HttpMethod.Delete, $"/api/homes/{homeId}/shopping-lists/{listId}")).EnsureSuccessStatusCode();
        var withoutList = await Send(owner.Token, HttpMethod.Get, $"/api/homes/{homeId}/shopping-lists");
        Assert.Empty((await withoutList.Content.ReadFromJsonAsync<JsonElement>()).EnumerateArray());
    }

    private Task<HttpResponseMessage> CreateEntry(string token, Guid homeId, string type, string category, string description, decimal amount, string occurredOn) =>
        SendJson(token, HttpMethod.Post, $"/api/homes/{homeId}/budget/entries", new { type, category, description, amount, occurredOn });

    private async Task<Account> Register(string name)
    {
        var email = $"{name}-{Guid.NewGuid():N}@example.test";
        const string password = "Integration-test-123!";
        (await fixture.Client.PostAsJsonAsync("/api/auth/register", new { name, email, password })).EnsureSuccessStatusCode();
        var response = await fixture.Client.PostAsJsonAsync("/api/auth/login", new { email, password });
        response.EnsureSuccessStatusCode();
        var json = await response.Content.ReadFromJsonAsync<JsonElement>();
        return new Account(json.GetProperty("accessToken").GetString()!);
    }

    private async Task<Guid> CreateHome(string token, string name)
    {
        var response = await SendJson(token, HttpMethod.Post, "/api/homes", new { name, timeZone = "Europe/Madrid" });
        response.EnsureSuccessStatusCode();
        return (await response.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();
    }

    private Task<HttpResponseMessage> SendJson(string token, HttpMethod method, string path, object body) =>
        Send(token, method, path, JsonContent.Create(body));

    private async Task<HttpResponseMessage> Send(string token, HttpMethod method, string path)
    {
        using var request = new HttpRequestMessage(method, path);
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
        return await fixture.Client.SendAsync(request);
    }

    private async Task<HttpResponseMessage> Send(string token, HttpMethod method, string path, HttpContent content)
    {
        using var request = new HttpRequestMessage(method, path) { Content = content };
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
        return await fixture.Client.SendAsync(request);
    }

    private sealed record Account(string Token);
}
