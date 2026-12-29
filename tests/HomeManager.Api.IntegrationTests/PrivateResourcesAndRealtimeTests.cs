using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.SignalR;
using Microsoft.AspNetCore.SignalR.Client;

namespace HomeManager.Api.IntegrationTests;

[Collection("Api")]
public sealed class PrivateResourcesAndRealtimeTests(ApiFixture fixture)
{
    [Theory]
    [InlineData("tasks")]
    [InlineData("task-boards")]
    [InlineData("issues")]
    [InlineData("shopping-lists")]
    [InlineData("meals")]
    public async Task SharedCollections_RejectMembersFromAnotherHome(string resource)
    {
        var owner = await Register($"{resource}-owner");
        var outsider = await Register($"{resource}-outsider");
        var protectedHomeId = await CreateHome(owner.Token, "Hogar protegido");
        await CreateHome(outsider.Token, "Otro hogar");

        var response = await Send(outsider.Token, HttpMethod.Get, $"/api/homes/{protectedHomeId}/{resource}");

        Assert.Equal(HttpStatusCode.Forbidden, response.StatusCode);
    }

    [Fact]
    public async Task Meals_AllowSeveralDishesPerSlot_AndCanBeEditedAndDeleted()
    {
        var owner = await Register("meal-owner");
        var homeId = await CreateHome(owner.Token, "Menú semanal");
        var plannedFor = new DateOnly(2026, 12, 10);

        var created = await SendJson(owner.Token, HttpMethod.Post, $"/api/homes/{homeId}/meals", new
        {
            title = "Tostadas con fruta", mealType = "Desayuno", plannedFor
        });
        Assert.Equal(HttpStatusCode.Created, created.StatusCode);
        var mealId = (await created.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();

        var second = await SendJson(owner.Token, HttpMethod.Post, $"/api/homes/{homeId}/meals", new
        {
            title = "Avena con plátano", mealType = "Breakfast", plannedFor
        });
        Assert.Equal(HttpStatusCode.Created, second.StatusCode);
        var secondMealId = (await second.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();

        var updated = await SendJson(owner.Token, HttpMethod.Patch, $"/api/homes/{homeId}/meals/{secondMealId}", new
        {
            title = "Avena, plátano y canela", mealType = "Breakfast", plannedFor
        });
        Assert.Equal(HttpStatusCode.OK, updated.StatusCode);

        var list = await Send(owner.Token, HttpMethod.Get, $"/api/homes/{homeId}/meals");
        var meals = (await list.Content.ReadFromJsonAsync<JsonElement>()).EnumerateArray().ToArray();
        Assert.Equal(2, meals.Length);
        Assert.Contains(meals, meal => meal.GetProperty("title").GetString() == "Tostadas con fruta");
        Assert.Contains(meals, meal => meal.GetProperty("title").GetString() == "Avena, plátano y canela");
        Assert.All(meals, meal => Assert.Equal("Breakfast", meal.GetProperty("mealType").GetString()));

        var deleted = await Send(owner.Token, HttpMethod.Delete, $"/api/homes/{homeId}/meals/{mealId}");
        Assert.Equal(HttpStatusCode.NoContent, deleted.StatusCode);
        var empty = await Send(owner.Token, HttpMethod.Get, $"/api/homes/{homeId}/meals");
        Assert.Single((await empty.Content.ReadFromJsonAsync<JsonElement>()).EnumerateArray());
    }

    [Fact]
    public async Task Recipes_CanBeCreatedEditedAndDeletedWithoutLeavingDanglingMeals()
    {
        var owner = await Register("recipe-owner");
        var homeId = await CreateHome(owner.Token, "Recetario");
        var created = await SendJson(owner.Token, HttpMethod.Post, $"/api/homes/{homeId}/recipes", new
        {
            name = "Crema de calabaza", description = "Triturar y servir.", servings = 4, preparationMinutes = 35,
            ingredients = new[] { new { name = "Calabaza", quantity = 800, unit = "g", productId = (Guid?)null } }
        });
        Assert.Equal(HttpStatusCode.Created, created.StatusCode);
        var recipeId = (await created.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();

        var updated = await SendJson(owner.Token, HttpMethod.Patch, $"/api/homes/{homeId}/recipes/{recipeId}", new
        {
            name = "Crema de calabaza suave", description = "Cocer, triturar y servir.", servings = 4, preparationMinutes = 40,
            ingredients = new[]
            {
                new { name = "Calabaza", quantity = 800, unit = "g", productId = (Guid?)null },
                new { name = "Caldo vegetal", quantity = 500, unit = "ml", productId = (Guid?)null }
            }
        });
        Assert.Equal(HttpStatusCode.OK, updated.StatusCode);

        var plannedFor = new DateOnly(2026, 12, 12);
        var meal = await SendJson(owner.Token, HttpMethod.Post, $"/api/homes/{homeId}/meals", new
        {
            title = "Crema de calabaza suave", mealType = "Cena", plannedFor, recipeId
        });
        Assert.Equal(HttpStatusCode.Created, meal.StatusCode);

        var deleted = await Send(owner.Token, HttpMethod.Delete, $"/api/homes/{homeId}/recipes/{recipeId}");
        Assert.Equal(HttpStatusCode.NoContent, deleted.StatusCode);
        var mealsResponse = await Send(owner.Token, HttpMethod.Get, $"/api/homes/{homeId}/meals");
        var savedMeal = (await mealsResponse.Content.ReadFromJsonAsync<JsonElement>()).EnumerateArray().Single();
        Assert.Equal(JsonValueKind.Null, savedMeal.GetProperty("recipeId").ValueKind);
    }

    [Fact]
    public async Task RecipeIngredients_AddOnlyMissingStockToShoppingListWithoutDuplicates()
    {
        var owner = await Register("recipe-shopping");
        var homeId = await CreateHome(owner.Token, "Receta y compra");
        var productResponse = await SendJson(owner.Token, HttpMethod.Post, $"/api/homes/{homeId}/products", new
        {
            name = "Tomate", quantity = 2, unit = "unidad", minimumQuantity = 1, category = "Alimentación"
        });
        var productId = (await productResponse.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();
        var recipeResponse = await SendJson(owner.Token, HttpMethod.Post, $"/api/homes/{homeId}/recipes", new
        {
            name = "Ensalada", description = "Mezclar.", servings = 2, preparationMinutes = 10,
            ingredients = new object[]
            {
                new { name = "Tomate", quantity = 5, unit = "unidad", productId = (Guid?)productId },
                new { name = "Pepino", quantity = 1, unit = "unidad", productId = (Guid?)null },
                new { name = "Tomate", quantity = 250, unit = "g", productId = (Guid?)null }
            }
        });
        var recipeId = (await recipeResponse.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();

        (await Send(owner.Token, HttpMethod.Post, $"/api/homes/{homeId}/recipes/{recipeId}/shopping-list")).EnsureSuccessStatusCode();
        (await Send(owner.Token, HttpMethod.Post, $"/api/homes/{homeId}/recipes/{recipeId}/shopping-list")).EnsureSuccessStatusCode();

        var listsResponse = await Send(owner.Token, HttpMethod.Get, $"/api/homes/{homeId}/shopping-lists");
        var list = (await listsResponse.Content.ReadFromJsonAsync<JsonElement>()).EnumerateArray().Single();
        Assert.Equal("Ingredientes del menú", list.GetProperty("name").GetString());
        var items = list.GetProperty("items").EnumerateArray().ToArray();
        Assert.Equal(3, items.Length);
        Assert.Equal(3m, items.Single(x => x.GetProperty("name").GetString() == "Tomate" && x.GetProperty("unit").GetString() == "unidad").GetProperty("quantity").GetDecimal());
        Assert.Equal(1m, items.Single(x => x.GetProperty("name").GetString() == "Pepino").GetProperty("quantity").GetDecimal());
        var weighedItem = items.Single(x => x.GetProperty("unit").GetString() == "g");
        Assert.Equal(250m, weighedItem.GetProperty("quantity").GetDecimal());
        Assert.Equal(JsonValueKind.Null, weighedItem.GetProperty("productId").ValueKind);
        var listId = list.GetProperty("id").GetGuid();
        var itemId = weighedItem.GetProperty("id").GetGuid();
        var purchasePath = $"/api/homes/{homeId}/shopping-lists/{listId}/items/{itemId}";
        (await SendJson(owner.Token, HttpMethod.Patch, purchasePath, new { isPurchased = true })).EnsureSuccessStatusCode();
        var beforeReceipt = await Send(owner.Token, HttpMethod.Get, $"/api/homes/{homeId}/products");
        Assert.Equal(2m, (await beforeReceipt.Content.ReadFromJsonAsync<JsonElement>()).EnumerateArray().Single().GetProperty("quantity").GetDecimal());

        var receipt = new { idempotencyKey = "receipt-test" };
        (await SendJson(owner.Token, HttpMethod.Post, $"/api/homes/{homeId}/shopping-lists/{listId}/receive", receipt)).EnsureSuccessStatusCode();
        (await SendJson(owner.Token, HttpMethod.Post, $"/api/homes/{homeId}/shopping-lists/{listId}/receive", receipt)).EnsureSuccessStatusCode();
        (await SendJson(owner.Token, HttpMethod.Put, $"/api/homes/{homeId}/products/{productId}/category", new { category = "Huerto y jardín" })).EnsureSuccessStatusCode();
        var afterReceipt = await Send(owner.Token, HttpMethod.Get, $"/api/homes/{homeId}/products");
        var stock = (await afterReceipt.Content.ReadFromJsonAsync<JsonElement>()).EnumerateArray().ToArray();
        Assert.Equal(2, stock.Length);
        var original = stock.Single(x => x.GetProperty("id").GetGuid() == productId);
        Assert.Equal(2m, original.GetProperty("quantity").GetDecimal());
        Assert.Equal("Huerto y jardín", original.GetProperty("category").GetString());
        Assert.Equal(250m, stock.Single(x => x.GetProperty("unit").GetString() == "g").GetProperty("quantity").GetDecimal());
    }

    [Fact]
    public async Task MenuWeek_CombinesPlannedServingsAndSubtractsStockOnce()
    {
        var owner = await Register("weekly-shopping");
        var outsider = await Register("weekly-outsider");
        var homeId = await CreateHome(owner.Token, "Menú semanal");
        var root = $"/api/homes/{homeId}";
        var week = new DateOnly(2026, 12, 21);
        var route = $"{root}/shopping-lists/from-menu-week?weekStart={week:yyyy-MM-dd}";
        var product = await SendJson(owner.Token, HttpMethod.Post, $"{root}/products",
            new { name = "Tomate", quantity = 2, unit = "unidad", minimumQuantity = 0 });
        product.EnsureSuccessStatusCode();
        var productId = (await product.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();

        async Task<Guid> Recipe(string title, string name, int quantity, Guid? linkedProduct)
        {
            var response = await SendJson(owner.Token, HttpMethod.Post, $"{root}/recipes", new
            {
                name = title, servings = 2, preparationMinutes = 10,
                ingredients = new[] { new { name, quantity, unit = "unidad", productId = linkedProduct } },
            });
            response.EnsureSuccessStatusCode();
            return (await response.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();
        }

        var salad = await Recipe("Ensalada", "tomate", 3, null);
        var soup = await Recipe("Sopa", "Tomate maduro", 4, productId);
        foreach (var (date, recipeId) in new[] { (week, salad), (week.AddDays(1), salad), (week.AddDays(6), soup), (week.AddDays(7), soup) })
        {
            var meal = await SendJson(owner.Token, HttpMethod.Post, $"{root}/meals",
                new { title = "Plato del día", mealType = "Cena", plannedFor = date, recipeId });
            meal.EnsureSuccessStatusCode();
        }

        Assert.Equal(HttpStatusCode.Forbidden, (await Send(outsider.Token, HttpMethod.Post, route)).StatusCode);
        (await Send(owner.Token, HttpMethod.Post, route)).EnsureSuccessStatusCode();
        (await Send(owner.Token, HttpMethod.Post, route)).EnsureSuccessStatusCode();

        var lists = await Send(owner.Token, HttpMethod.Get, $"{root}/shopping-lists");
        var list = (await lists.Content.ReadFromJsonAsync<JsonElement>()).EnumerateArray().Single();
        var item = list.GetProperty("items").EnumerateArray().Single();
        Assert.Equal("Tomate", item.GetProperty("name").GetString());
        Assert.Equal(8m, item.GetProperty("quantity").GetDecimal());
        var stock = await Send(owner.Token, HttpMethod.Get, $"{root}/products");
        var stored = (await stock.Content.ReadFromJsonAsync<JsonElement>()).EnumerateArray().Single();
        Assert.Equal(2m, stored.GetProperty("quantity").GetDecimal());
    }

    [Fact]
    public async Task InventoryBatches_RejectMembersFromAnotherHome()
    {
        var owner = await Register("batch-owner");
        var outsider = await Register("batch-outsider");
        var homeId = await CreateHome(owner.Token, "Lotes");
        await CreateHome(outsider.Token, "Otro hogar");
        var productResponse = await SendJson(owner.Token, HttpMethod.Post, $"/api/homes/{homeId}/products", new
        {
            name = "Yogur", quantity = 0, unit = "unidad", minimumQuantity = 0
        });
        var productId = (await productResponse.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();
        var created = await SendJson(owner.Token, HttpMethod.Post, $"/api/homes/{homeId}/products/{productId}/batches", new
        {
            quantity = 4, expiresOn = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(5)), idempotencyKey = $"batch-{Guid.NewGuid():N}"
        });
        created.EnsureSuccessStatusCode();

        var response = await Send(outsider.Token, HttpMethod.Get, $"/api/homes/{homeId}/products/{productId}/batches");

        Assert.Equal(HttpStatusCode.Forbidden, response.StatusCode);
    }

    [Fact]
    public async Task TaskBoards_GroupTasksAndStayInsideTheirHome()
    {
        var owner = await Register("board-owner");
        var outsider = await Register("board-outsider");
        var homeId = await CreateHome(owner.Token, "Rutinas");
        var outsiderHomeId = await CreateHome(outsider.Token, "Otro hogar");
        var boardResponse = await SendJson(owner.Token, HttpMethod.Post, $"/api/homes/{homeId}/task-boards", new
        {
            name = "Rutina diaria", description = "Tareas que repetimos en casa", template = "daily"
        });
        boardResponse.EnsureSuccessStatusCode();
        var createdBoard = await boardResponse.Content.ReadFromJsonAsync<JsonElement>();
        var boardId = createdBoard.GetProperty("id").GetGuid();
        Assert.Equal(5, createdBoard.GetProperty("taskCount").GetInt32());
        var foreignBoardResponse = await SendJson(outsider.Token, HttpMethod.Post, $"/api/homes/{outsiderHomeId}/task-boards", new
        {
            name = "Privado", description = "Otro hogar"
        });
        var foreignBoardId = (await foreignBoardResponse.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();
        var taskResponse = await SendJson(owner.Token, HttpMethod.Post, $"/api/homes/{homeId}/tasks", new
        {
            title = "Preparar mochilas", priority = "Normal", checklist = Array.Empty<string>(), boardId
        });
        taskResponse.EnsureSuccessStatusCode();
        var taskId = (await taskResponse.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();

        var foreignAssignment = await SendJson(owner.Token, HttpMethod.Patch, $"/api/homes/{homeId}/tasks/{taskId}/board", new
        {
            boardId = foreignBoardId
        });
        Assert.Equal(HttpStatusCode.BadRequest, foreignAssignment.StatusCode);
        var tasks = await Send(owner.Token, HttpMethod.Get, $"/api/homes/{homeId}/tasks");
        var taskItems = (await tasks.Content.ReadFromJsonAsync<JsonElement>()).EnumerateArray().ToArray();
        Assert.Equal(6, taskItems.Length);
        Assert.All(taskItems, item => Assert.Equal(boardId, item.GetProperty("boardId").GetGuid()));
        Assert.Contains(taskItems, item => item.GetProperty("title").GetString() == "Preparar el día siguiente");

        (await Send(owner.Token, HttpMethod.Delete, $"/api/homes/{homeId}/task-boards/{boardId}")).EnsureSuccessStatusCode();
        var afterDelete = await Send(owner.Token, HttpMethod.Get, $"/api/homes/{homeId}/tasks");
        Assert.All((await afterDelete.Content.ReadFromJsonAsync<JsonElement>()).EnumerateArray(), item =>
            Assert.Equal(JsonValueKind.Null, item.GetProperty("boardId").ValueKind));
    }

    [Fact]
    public async Task IssueAttachments_RejectMembersFromAnotherHome()
    {
        var owner = await Register("attachment-owner");
        var outsider = await Register("attachment-outsider");
        var homeId = await CreateHome(owner.Token, "Adjuntos");
        await CreateHome(outsider.Token, "Otro hogar");
        var issueResponse = await SendJson(owner.Token, HttpMethod.Post, $"/api/homes/{homeId}/issues", new
        {
            title = "Humedad", priority = "Normal"
        });
        var issueId = (await issueResponse.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();
        using var upload = new MultipartFormDataContent();
        var file = new ByteArrayContent(Encoding.UTF8.GetBytes("informe"));
        file.Headers.ContentType = new MediaTypeHeaderValue("text/plain");
        upload.Add(file, "file", "informe.txt");
        var uploaded = await Send(owner.Token, HttpMethod.Post, $"/api/homes/{homeId}/issues/{issueId}/attachments", upload);
        uploaded.EnsureSuccessStatusCode();
        var attachmentId = (await uploaded.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();

        var response = await Send(outsider.Token, HttpMethod.Get, $"/api/homes/{homeId}/issues/{issueId}/attachments/{attachmentId}");

        Assert.Equal(HttpStatusCode.Forbidden, response.StatusCode);
    }

    [Fact]
    public async Task PrivateDocument_IsHiddenUntilOwnerGrantsAccess()
    {
        var owner = await Register("document-owner");
        var member = await Register("document-member");
        var homeId = await CreateHome(owner.Token, "Documentos");
        await AddMember(homeId, owner.Token, member);

        using var upload = new MultipartFormDataContent();
        upload.Add(new StringContent("Contrato privado"), "title");
        upload.Add(new StringContent("true"), "isPrivate");
        var file = new ByteArrayContent(Encoding.UTF8.GetBytes("%PDF-1.4 test"));
        file.Headers.ContentType = new MediaTypeHeaderValue("application/pdf");
        upload.Add(file, "file", "contrato.pdf");
        var created = await Send(owner.Token, HttpMethod.Post, $"/api/homes/{homeId}/documents", upload);
        created.EnsureSuccessStatusCode();
        var document = await created.Content.ReadFromJsonAsync<JsonElement>();
        var documentId = document.GetProperty("id").GetGuid();

        var hidden = await Send(member.Token, HttpMethod.Get, $"/api/homes/{homeId}/documents");
        Assert.Empty((await hidden.Content.ReadFromJsonAsync<JsonElement>()).EnumerateArray());

        var access = await SendJson(owner.Token, HttpMethod.Put, $"/api/homes/{homeId}/documents/{documentId}/access", new
        {
            isPrivate = true, allowedUserIds = new[] { member.UserId }
        });
        access.EnsureSuccessStatusCode();
        var visible = await Send(member.Token, HttpMethod.Get, $"/api/homes/{homeId}/documents");
        Assert.Single((await visible.Content.ReadFromJsonAsync<JsonElement>()).EnumerateArray());
    }

    [Fact]
    public async Task Reminders_ArePersonalInsideSharedHome()
    {
        var first = await Register("reminder-owner");
        var second = await Register("reminder-member");
        var homeId = await CreateHome(first.Token, "Recordatorios");
        await AddMember(homeId, first.Token, second);
        var taskResponse = await SendJson(first.Token, HttpMethod.Post, $"/api/homes/{homeId}/tasks", new
        {
            title = "Tarea común", priority = "Normal", checklist = Array.Empty<string>()
        });
        var task = await taskResponse.Content.ReadFromJsonAsync<JsonElement>();
        var taskId = task.GetProperty("id").GetGuid();
        var scheduledAt = DateTimeOffset.UtcNow.AddHours(2);
        await SendJson(first.Token, HttpMethod.Post, $"/api/homes/{homeId}/reminders", new
        {
            targetType = "Task", targetId = taskId, scheduledAt, idempotencyKey = $"first-{Guid.NewGuid():N}"
        });
        await SendJson(second.Token, HttpMethod.Post, $"/api/homes/{homeId}/reminders", new
        {
            targetType = "Task", targetId = taskId, scheduledAt, idempotencyKey = $"second-{Guid.NewGuid():N}"
        });

        var firstList = await Send(first.Token, HttpMethod.Get, $"/api/homes/{homeId}/reminders");
        var secondList = await Send(second.Token, HttpMethod.Get, $"/api/homes/{homeId}/reminders");
        Assert.Single((await firstList.Content.ReadFromJsonAsync<JsonElement>()).EnumerateArray());
        Assert.Single((await secondList.Content.ReadFromJsonAsync<JsonElement>()).EnumerateArray());
    }

    [Fact]
    public async Task SignalR_NotifiesMembersAndRejectsOutsiders()
    {
        var owner = await Register("signalr-owner");
        var member = await Register("signalr-member");
        var outsider = await Register("signalr-outsider");
        var homeId = await CreateHome(owner.Token, "SignalR");
        await AddMember(homeId, owner.Token, member);
        await using var ownerConnection = fixture.CreateHubConnection(owner.Token);
        await using var memberConnection = fixture.CreateHubConnection(member.Token);
        await using var outsiderConnection = fixture.CreateHubConnection(outsider.Token);
        await Task.WhenAll(ownerConnection.StartAsync(), memberConnection.StartAsync(), outsiderConnection.StartAsync());
        await Task.WhenAll(ownerConnection.InvokeAsync("JoinHome", homeId), memberConnection.InvokeAsync("JoinHome", homeId));
        await Assert.ThrowsAsync<HubException>(() => outsiderConnection.InvokeAsync("JoinHome", homeId));
        var received = new TaskCompletionSource<HomeChanged>(TaskCreationOptions.RunContinuationsAsynchronously);
        using var subscription = memberConnection.On<HomeChanged>("HomeChanged", message => received.TrySetResult(message));

        var response = await SendJson(owner.Token, HttpMethod.Post, $"/api/homes/{homeId}/issues", new
        {
            title = "Fuga", priority = "Urgent"
        });
        response.EnsureSuccessStatusCode();
        var message = await received.Task.WaitAsync(TimeSpan.FromSeconds(5));

        Assert.Equal(homeId, message.HomeId);
        Assert.Equal("issues", message.Resource);
    }

    private async Task<Account> Register(string name)
    {
        var email = $"{name}-{Guid.NewGuid():N}@example.test";
        const string password = "Integration-test-123!";
        (await fixture.Client.PostAsJsonAsync("/api/auth/register", new { name, email, password })).EnsureSuccessStatusCode();
        var response = await fixture.Client.PostAsJsonAsync("/api/auth/login", new { email, password });
        response.EnsureSuccessStatusCode();
        var json = await response.Content.ReadFromJsonAsync<JsonElement>();
        return new Account(json.GetProperty("accessToken").GetString()!, json.GetProperty("user").GetProperty("id").GetGuid(), email);
    }

    private async Task<Guid> CreateHome(string token, string name)
    {
        var response = await SendJson(token, HttpMethod.Post, "/api/homes", new { name, timeZone = "Europe/Madrid" });
        response.EnsureSuccessStatusCode();
        return (await response.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();
    }

    private async Task AddMember(Guid homeId, string ownerToken, Account member)
    {
        var invitation = await SendJson(ownerToken, HttpMethod.Post, $"/api/homes/{homeId}/invitations", new { email = member.Email });
        var token = (await invitation.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("token").GetString();
        (await SendJson(member.Token, HttpMethod.Post, $"/api/invitations/{token}/accept", new { })).EnsureSuccessStatusCode();
    }

    private Task<HttpResponseMessage> SendJson(string token, HttpMethod method, string path, object body) =>
        Send(token, method, path, JsonContent.Create(body));

    private async Task<HttpResponseMessage> Send(string token, HttpMethod method, string path, HttpContent? content = null)
    {
        using var request = new HttpRequestMessage(method, path) { Content = content };
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
        return await fixture.Client.SendAsync(request);
    }

    private sealed record Account(string Token, Guid UserId, string Email);
    private sealed record HomeChanged(Guid HomeId, string Resource, DateTimeOffset ChangedAt);
}
