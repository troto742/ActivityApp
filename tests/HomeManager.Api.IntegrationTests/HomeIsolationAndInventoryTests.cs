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
    public async Task ShoppingReceipt_PreservesTheCatalogCategory()
    {
        var account = await CreateUserAndHome("tools-catalog");
        var root = $"/api/homes/{account.HomeId}";
        var list = await ReadShoppingResult(await Send(account.Token, HttpMethod.Post, $"{root}/shopping-lists", new { name = "Ferretería" }));
        var listPath = $"{root}/shopping-lists/{list.GetProperty("id").GetGuid()}";
        var item = await ReadShoppingResult(await Send(account.Token, HttpMethod.Post, $"{listPath}/items", new
        {
            name = "Organizador de tornillos", quantity = 1, unit = "unidad", category = "Bricolaje y herramientas",
        }));
        Assert.Equal("Bricolaje y herramientas", item.GetProperty("category").GetString());
        (await Send(account.Token, HttpMethod.Patch, $"{listPath}/items/{item.GetProperty("id").GetGuid()}", new { isPurchased = true })).EnsureSuccessStatusCode();
        (await Send(account.Token, HttpMethod.Post, $"{listPath}/receive", new { idempotencyKey = "tools-receipt" })).EnsureSuccessStatusCode();
        var products = await ReadShoppingResult(await Send(account.Token, HttpMethod.Get, $"{root}/products"));
        Assert.Equal("Bricolaje y herramientas", Assert.Single(products.EnumerateArray()).GetProperty("category").GetString());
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
                kilocaloriesPerServing = 485, diet = "Vegetarian",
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
        Assert.Equal(485, recipe.GetProperty("kilocaloriesPerServing").GetInt32());
        Assert.Equal("Vegetarian", recipe.GetProperty("diet").GetString());
    }

    private static async Task<JsonElement> ReadShoppingResult(HttpResponseMessage response)
    {
        response.EnsureSuccessStatusCode();
        return await response.Content.ReadFromJsonAsync<JsonElement>();
    }

    [Fact]
    public async Task PlanSuggestedMeal_PreservesSlotAndServingsAndAppliesARepeatedSubmissionOnce()
    {
        var account = await CreateUserAndHome("plan-suggested-meal");
        var another = await CreateUserAndHome("plan-suggested-meal-other");
        var mealsPath = $"/api/homes/{account.HomeId}/meals";
        var plan = new
        {
            title = "Huevos revueltos", mealType = "Breakfast", plannedFor = "2027-01-03", servings = 3,
            creationKey = "suggested-breakfast",
            baseRecipe = new { name = "Huevos revueltos", servings = 2, preparationMinutes = 10,
                ingredients = new[] { new { name = "Huevos", quantity = 4, unit = "unidad" } } },
        };
        var concurrent = await Task.WhenAll(Send(account.Token, HttpMethod.Post, mealsPath, plan),
            Send(account.Token, HttpMethod.Post, mealsPath, plan));
        var first = await ReadShoppingResult(concurrent[0]);
        var retry = await ReadShoppingResult(concurrent[1]);
        Assert.Equal(first.GetProperty("id").GetGuid(), retry.GetProperty("id").GetGuid());
        var stored = await ReadShoppingResult(await Send(account.Token, HttpMethod.Get, mealsPath));
        var meal = Assert.Single(stored.EnumerateArray());
        Assert.Equal("2027-01-03", meal.GetProperty("plannedFor").GetString());
        Assert.Equal("Breakfast", meal.GetProperty("mealType").GetString());
        Assert.Equal(3, meal.GetProperty("servings").GetInt32());
        Assert.NotEqual(Guid.Empty, meal.GetProperty("recipeId").GetGuid());

        var ownRecipe = meal.GetProperty("recipeId").GetGuid();
        var savedPlan = new { title = "Huevos revueltos", mealType = "Lunch", plannedFor = "2027-01-05", servings = 4,
            recipeId = ownRecipe, creationKey = "suggested-lunch" };
        Assert.Equal(HttpStatusCode.BadRequest, (await Send(another.Token, HttpMethod.Post,
            $"/api/homes/{another.HomeId}/meals", savedPlan)).StatusCode);
        var saved = await ReadShoppingResult(await Send(account.Token, HttpMethod.Post, mealsPath, savedPlan));
        Assert.Equal(4, saved.GetProperty("servings").GetInt32());
        Assert.Equal(ownRecipe, saved.GetProperty("recipeId").GetGuid());
    }

    [Fact]
    public async Task MenuWeek_CopiesOnceAndSavesOnlyReviewedIngredientsWithoutChangingStock()
    {
        var account = await CreateUserAndHome("menu-week");
        var outsider = await CreateUserAndHome("menu-week-outsider");
        var root = $"/api/homes/{account.HomeId}";
        var product = await ReadShoppingResult(await Send(account.Token, HttpMethod.Post, $"{root}/products",
            new { name = "Harina", quantity = 0.25m, unit = "kg", minimumQuantity = 0 }));
        var recipe = await ReadShoppingResult(await Send(account.Token, HttpMethod.Post, $"{root}/recipes", new
        {
            name = "Pan", servings = 2, preparationMinutes = 40,
            ingredients = new[] { new { name = "Harina", quantity = 300, unit = "g" }, new { name = "Agua", quantity = 200, unit = "ml" } },
        }));
        var recipeId = recipe.GetProperty("id").GetGuid();
        (await Send(account.Token, HttpMethod.Post, $"{root}/meals",
            new { title = "Pan", mealType = "Dinner", plannedFor = "2026-12-29", recipeId, servings = 4 })).EnsureSuccessStatusCode();
        (await Send(account.Token, HttpMethod.Post, $"{root}/meals",
            new { title = "Pan", mealType = "Lunch", plannedFor = "2026-12-31", recipeId })).EnsureSuccessStatusCode();
        (await Send(account.Token, HttpMethod.Post, $"{root}/meals",
            new { title = "Fruta", mealType = "Snack", plannedFor = "2027-01-05" })).EnsureSuccessStatusCode();

        var copyPath = $"{root}/meals/copy-week";
        var copy = new { sourceWeek = "2026-12-28", targetWeek = "2027-01-04" };
        Assert.Equal(HttpStatusCode.Forbidden, (await Send(outsider.Token, HttpMethod.Post, copyPath, copy)).StatusCode);
        Assert.Equal(2, (await ReadShoppingResult(await Send(account.Token, HttpMethod.Post, copyPath, copy))).GetProperty("copied").GetInt32());
        Assert.Equal(2, (await ReadShoppingResult(await Send(account.Token, HttpMethod.Post, copyPath, copy))).GetProperty("alreadyCopied").GetInt32());
        var meals = await ReadShoppingResult(await Send(account.Token, HttpMethod.Get, $"{root}/meals"));
        Assert.Equal(5, meals.GetArrayLength());
        var dinner = Assert.Single(meals.EnumerateArray(), meal => meal.GetProperty("plannedFor").GetString() == "2027-01-05"
            && meal.GetProperty("mealType").GetString() == "Dinner");
        Assert.Equal(4, dinner.GetProperty("servings").GetInt32());
        Assert.Equal(recipeId, dinner.GetProperty("recipeId").GetGuid());

        var previewPath = $"{root}/shopping-lists/menu-week-preview?weekStart=2027-01-04";
        Assert.Equal(HttpStatusCode.Forbidden, (await Send(outsider.Token, HttpMethod.Get, previewPath)).StatusCode);
        var preview = await ReadShoppingResult(await Send(account.Token, HttpMethod.Get, previewPath));
        Assert.Equal(1, preview.GetProperty("mealsWithoutIngredients").GetInt32());
        var ingredients = preview.GetProperty("items").EnumerateArray().ToArray();
        var flour = Assert.Single(ingredients, item => item.GetProperty("name").GetString() == "Harina");
        Assert.Equal("kg", flour.GetProperty("unit").GetString());
        Assert.Equal(0.90m, flour.GetProperty("required").GetDecimal());
        Assert.Equal(0.65m, flour.GetProperty("quantity").GetDecimal());
        Assert.Equal(600m, Assert.Single(ingredients, item => item.GetProperty("name").GetString() == "Agua").GetProperty("quantity").GetDecimal());
        var before = await ReadShoppingResult(await Send(account.Token, HttpMethod.Get, $"{root}/shopping-lists"));
        Assert.Equal(0, before.GetArrayLength());

        var draftPath = $"{root}/shopping-lists/menu-week-draft";
        var draft = new
        {
            weekStart = "2027-01-04", name = "Compra de la semana", idempotencyKey = "menu-week-test",
            items = new[] { new { id = flour.GetProperty("id").GetString(), quantity = 0.8m } },
        };
        var results = await Task.WhenAll(Send(account.Token, HttpMethod.Post, draftPath, draft), Send(account.Token, HttpMethod.Post, draftPath, draft));
        var listId = (await ReadShoppingResult(results[0])).GetProperty("id").GetGuid();
        Assert.Equal(listId, (await ReadShoppingResult(results[1])).GetProperty("id").GetGuid());
        var lists = await ReadShoppingResult(await Send(account.Token, HttpMethod.Get, $"{root}/shopping-lists"));
        var item = Assert.Single(Assert.Single(lists.EnumerateArray()).GetProperty("items").EnumerateArray());
        Assert.Equal(product.GetProperty("id").GetGuid(), item.GetProperty("productId").GetGuid());
        Assert.Equal(0.8m, item.GetProperty("quantity").GetDecimal());
        var stock = await ReadShoppingResult(await Send(account.Token, HttpMethod.Get, $"{root}/products"));
        Assert.Equal(0.25m, Assert.Single(stock.EnumerateArray()).GetProperty("quantity").GetDecimal());
    }

    [Fact]
    public async Task MenuWeek_CreditsUnreceivedShoppingAndRejectsAnOutdatedDraft()
    {
        var account = await CreateUserAndHome("menu-shopping-coverage");
        var other = await CreateUserAndHome("menu-shopping-coverage-other");
        var root = $"/api/homes/{account.HomeId}";
        var shopping = $"{root}/shopping-lists";
        var product = await ReadShoppingResult(await Send(account.Token, HttpMethod.Post, $"{root}/products",
            new { name = "Arroz", quantity = 0.2m, unit = "kg", minimumQuantity = 0 }));
        var productId = product.GetProperty("id").GetGuid();
        (await Send(account.Token, HttpMethod.Post, $"{root}/meals", new
        {
            title = "Arroz del lunes", mealType = "Lunch", plannedFor = "2026-12-28",
            baseRecipe = new { name = "Arroz del lunes", servings = 2, preparationMinutes = 30,
                ingredients = new[] { new { name = "Arroz", quantity = 800, unit = "g" } } },
        })).EnsureSuccessStatusCode();

        var weekly = await ReadShoppingResult(await Send(account.Token, HttpMethod.Post, shopping, new { name = "Compra semanal" }));
        var weeklyPath = $"{shopping}/{weekly.GetProperty("id").GetGuid()}";
        (await Send(account.Token, HttpMethod.Post, $"{weeklyPath}/items", new { name = "Arroz", quantity = 300, unit = "g" })).EnsureSuccessStatusCode();
        (await Send(account.Token, HttpMethod.Post, $"{weeklyPath}/items", new { name = "Arroz", quantity = 3, unit = "unidad" })).EnsureSuccessStatusCode();
        var pickup = await ReadShoppingResult(await Send(account.Token, HttpMethod.Post, shopping, new { name = "Pedido para recoger" }));
        var pickupPath = $"{shopping}/{pickup.GetProperty("id").GetGuid()}";
        var pending = await ReadShoppingResult(await Send(account.Token, HttpMethod.Post, $"{pickupPath}/items",
            new { name = "Arroz integral", quantity = 0.2m, unit = "kg", productId }));
        (await Send(account.Token, HttpMethod.Patch, $"{pickupPath}/items/{pending.GetProperty("id").GetGuid()}", new { isPurchased = true })).EnsureSuccessStatusCode();
        var otherLists = $"/api/homes/{other.HomeId}/shopping-lists";
        var otherList = await ReadShoppingResult(await Send(other.Token, HttpMethod.Post, otherLists, new { name = "Otro hogar" }));
        (await Send(other.Token, HttpMethod.Post, $"{otherLists}/{otherList.GetProperty("id").GetGuid()}/items",
            new { name = "Arroz", quantity = 10, unit = "kg" })).EnsureSuccessStatusCode();

        var previewPath = $"{shopping}/menu-week-preview?weekStart=2026-12-28";
        var preview = await ReadShoppingResult(await Send(account.Token, HttpMethod.Get, previewPath));
        var row = Assert.Single(preview.GetProperty("items").EnumerateArray());
        var id = row.GetProperty("id").GetString();
        Assert.Equal(0.1m, row.GetProperty("quantity").GetDecimal());
        Assert.Equal(0.2m, row.GetProperty("available").GetDecimal());
        var lists = row.GetProperty("pendingLists").EnumerateArray().ToDictionary(list => list.GetProperty("name").GetString()!);
        Assert.Equal(2, lists.Count);
        Assert.Equal(0.3m, lists["Compra semanal"].GetProperty("toBuy").GetDecimal());
        Assert.Equal(0.2m, lists["Pedido para recoger"].GetProperty("awaitingReceipt").GetDecimal());

        (await Send(account.Token, HttpMethod.Post, $"{pickupPath}/receive", new { idempotencyKey = "pickup-receipt" })).EnsureSuccessStatusCode();
        preview = await ReadShoppingResult(await Send(account.Token, HttpMethod.Get, previewPath));
        row = Assert.Single(preview.GetProperty("items").EnumerateArray());
        Assert.Equal(0.4m, row.GetProperty("available").GetDecimal());
        Assert.Equal(0.1m, row.GetProperty("quantity").GetDecimal());
        Assert.Single(row.GetProperty("pendingLists").EnumerateArray());

        var draftPath = $"{shopping}/menu-week-draft";
        var draft = new { weekStart = "2026-12-28", name = "Lo que queda", idempotencyKey = "rest-a",
            items = new[] { new { id, quantity = 0.1m, expectedQuantity = 0.1m } } };
        var competingDraft = new { draft.weekStart, draft.name, idempotencyKey = "rest-b", draft.items };
        var results = await Task.WhenAll(Send(account.Token, HttpMethod.Post, draftPath, draft),
            Send(account.Token, HttpMethod.Post, draftPath, competingDraft));
        Assert.Single(results, response => response.StatusCode == HttpStatusCode.Created);
        Assert.Single(results, response => response.StatusCode == HttpStatusCode.Conflict);
        preview = await ReadShoppingResult(await Send(account.Token, HttpMethod.Get, previewPath));
        Assert.Empty(preview.GetProperty("items").EnumerateArray());
        Assert.Equal(id, Assert.Single(preview.GetProperty("coveredItems").EnumerateArray()).GetProperty("id").GetString());
    }

    [Fact]
    public async Task MealCooking_ConfirmsOnceAndWithdrawsFromUnexpiredBatchesInOrder()
    {
        var account = await CreateUserAndHome("meal-cooking");
        var outsider = await CreateUserAndHome("meal-cooking-outsider");
        var root = $"/api/homes/{account.HomeId}";
        var product = await ReadShoppingResult(await Send(account.Token, HttpMethod.Post, $"{root}/products",
            new { name = "Harina", quantity = 0.1m, unit = "kg", minimumQuantity = 0 }));
        var batchesPath = $"{root}/products/{product.GetProperty("id").GetGuid()}/batches";
        var today = DateOnly.FromDateTime(DateTime.UtcNow);
        foreach (var (quantity, days, code) in new[] { (0.4m, -5, "expired"), (0.5m, 4, "early"), (0.2m, 10, "late") })
        {
            (await Send(account.Token, HttpMethod.Post, batchesPath,
                new { quantity, expiresOn = today.AddDays(days), lotCode = code, idempotencyKey = code })).EnsureSuccessStatusCode();
        }
        var meal = await ReadShoppingResult(await Send(account.Token, HttpMethod.Post, $"{root}/meals", new
        {
            title = "Pan", mealType = "Dinner", plannedFor = "2026-12-29", servings = 4,
            baseRecipe = new { name = "Pan", servings = 2, preparationMinutes = 40,
                ingredients = new[] { new { name = "Harina", quantity = 500, unit = "g" } } },
        }));
        var mealPath = $"{root}/meals/{meal.GetProperty("id").GetGuid()}";
        Assert.Equal(HttpStatusCode.Forbidden, (await Send(outsider.Token, HttpMethod.Get, $"{mealPath}/cooking-preview")).StatusCode);
        var preview = await ReadShoppingResult(await Send(account.Token, HttpMethod.Get, $"{mealPath}/cooking-preview"));
        Assert.Equal(JsonValueKind.Null, preview.GetProperty("cookedAt").ValueKind);
        var ingredient = Assert.Single(preview.GetProperty("items").EnumerateArray());
        var id = ingredient.GetProperty("id").GetString();
        Assert.Equal(1m, ingredient.GetProperty("required").GetDecimal());
        Assert.Equal(0.8m, ingredient.GetProperty("available").GetDecimal());
        var invalid = await Send(account.Token, HttpMethod.Post, $"{mealPath}/cook", new { items = new[] { new { id, quantity = 0.9m } } });
        Assert.Equal(HttpStatusCode.Conflict, invalid.StatusCode);

        var body = new { items = new[] { new { id, quantity = 0.6m } } };
        Assert.Equal(HttpStatusCode.Forbidden, (await Send(outsider.Token, HttpMethod.Post, $"{mealPath}/cook", body)).StatusCode);
        var results = await Task.WhenAll(Send(account.Token, HttpMethod.Post, $"{mealPath}/cook", body),
            Send(account.Token, HttpMethod.Post, $"{mealPath}/cook", body));
        var outcomes = await Task.WhenAll(results.Select(ReadShoppingResult));
        Assert.Single(outcomes, outcome => !outcome.GetProperty("alreadyCooked").GetBoolean());
        Assert.Equal(outcomes[0].GetProperty("cookedAt").GetDateTimeOffset(), outcomes[1].GetProperty("cookedAt").GetDateTimeOffset());

        var inventory = await ReadShoppingResult(await Send(account.Token, HttpMethod.Get, $"{root}/products"));
        Assert.Equal(0.6m, Assert.Single(inventory.EnumerateArray()).GetProperty("quantity").GetDecimal());
        var lots = await ReadShoppingResult(await Send(account.Token, HttpMethod.Get, batchesPath));
        var lotQuantities = lots.EnumerateArray().ToDictionary(lot => lot.GetProperty("lotCode").GetString()!, lot => lot.GetProperty("quantity").GetDecimal());
        Assert.Equal(0.4m, lotQuantities["expired"]);
        Assert.Equal(0.1m, lotQuantities["late"]);
        Assert.False(lotQuantities.ContainsKey("early"));
        var shopping = await ReadShoppingResult(await Send(account.Token, HttpMethod.Get,
            $"{root}/shopping-lists/menu-week-preview?weekStart=2026-12-28"));
        Assert.Empty(shopping.GetProperty("items").EnumerateArray());
    }

    [Fact]
    public async Task RecipeSuggestions_PrioritizesUsableExpiringStockAndReportsMissingQuantities()
    {
        var account = await CreateUserAndHome("recipe-suggestions");
        var outsider = await CreateUserAndHome("recipe-suggestions-outsider");
        var root = $"/api/homes/{account.HomeId}";
        var rice = await ReadShoppingResult(await Send(account.Token, HttpMethod.Post, $"{root}/products",
            new { name = "Arroz", quantity = 0.3m, unit = "kg", minimumQuantity = 0 }));
        (await Send(account.Token, HttpMethod.Post, $"{root}/products",
            new { name = "Huevos", quantity = 2m, unit = "unit", minimumQuantity = 0 })).EnsureSuccessStatusCode();
        var today = DateOnly.FromDateTime(DateTime.UtcNow);
        var batches = $"{root}/products/{rice.GetProperty("id").GetGuid()}/batches";
        foreach (var (amount, days, key) in new[] { (0.4m, -5, "old"), (0.6m, 4, "soon") })
        {
            (await Send(account.Token, HttpMethod.Post, batches,
                new { quantity = amount, expiresOn = today.AddDays(days), idempotencyKey = key })).EnsureSuccessStatusCode();
        }

        var ready = await ReadShoppingResult(await Send(account.Token, HttpMethod.Post, $"{root}/recipes", new
        {
            name = "Arroz salteado", servings = 2, preparationMinutes = 25,
            ingredients = new[] { new { name = "Arroz", quantity = 600m, unit = "g" }, new { name = "Arroz", quantity = 0.2m, unit = "kg" } },
        }));
        (await Send(account.Token, HttpMethod.Post, $"{root}/recipes", new
        {
            name = "Huevos al plato", servings = 1, preparationMinutes = 12,
            ingredients = new[] { new { name = "Huevos", quantity = 2, unit = "unidad" } },
        })).EnsureSuccessStatusCode();
        var path = $"{root}/recipes/suggestions";
        var body = new
        {
            ideas = new[]
            {
                new { name = "Arroz salteado", servings = 2, ingredients = new[] { new { name = "Arroz", quantity = 200m, unit = "g" } } },
                new { name = "Arroz con leche", servings = 2, ingredients = new[] { new { name = "Arroz", quantity = 1000m, unit = "g" }, new { name = "Leche", quantity = 500m, unit = "ml" } } },
                new { name = "Tostada sola", servings = 1, ingredients = new[] { new { name = "Pan", quantity = 1m, unit = "rebanada" } } },
            }
        };
        Assert.Equal(HttpStatusCode.Forbidden, (await Send(outsider.Token, HttpMethod.Post, path, body)).StatusCode);
        var results = (await ReadShoppingResult(await Send(account.Token, HttpMethod.Post, path, body))).EnumerateArray().ToArray();
        Assert.Equal(new[] { "Arroz salteado", "Huevos al plato", "Arroz con leche" }, results.Select(item => item.GetProperty("name").GetString()));
        Assert.Equal(ready.GetProperty("id").GetGuid(), results[0].GetProperty("recipeId").GetGuid());
        Assert.Empty(results[0].GetProperty("missing").EnumerateArray());
        var expiring = Assert.Single(results[0].GetProperty("expiring").EnumerateArray());
        Assert.Equal("Arroz", expiring.GetProperty("name").GetString());
        Assert.Equal(today.AddDays(4).ToString("yyyy-MM-dd"), expiring.GetProperty("expiresOn").GetString());
        Assert.Equal(JsonValueKind.Null, results[2].GetProperty("recipeId").ValueKind);
        var missing = results[2].GetProperty("missing").EnumerateArray().ToArray();
        Assert.Equal(2, missing.Length);
        var missingRice = Assert.Single(missing, item => item.GetProperty("name").GetString() == "Arroz");
        Assert.Equal(0.1m, missingRice.GetProperty("quantity").GetDecimal());
        Assert.Equal("kg", missingRice.GetProperty("unit").GetString());
        var products = await ReadShoppingResult(await Send(account.Token, HttpMethod.Get, $"{root}/products"));
        Assert.Equal(1.3m, Assert.Single(products.EnumerateArray(), item => item.GetProperty("name").GetString() == "Arroz").GetProperty("quantity").GetDecimal());
    }

    [Fact]
    public async Task MealTemplates_KeepTheSnapshotAndApplyOnlySelectedEntriesOnce()
    {
        var account = await CreateUserAndHome("meal-template-week");
        var outsider = await CreateUserAndHome("meal-template-week-outsider");
        var root = $"/api/homes/{account.HomeId}";
        var templatesPath = $"{root}/meal-templates";
        var applyPath = $"{root}/meals/apply-template";
        var recipe = await ReadShoppingResult(await Send(account.Token, HttpMethod.Post, $"{root}/recipes", new
        {
            name = "Sopa", servings = 3, preparationMinutes = 25,
            ingredients = new[] { new { name = "Caldo", quantity = 450, unit = "ml" } },
        }));
        var recipeId = recipe.GetProperty("id").GetGuid();
        var original = await ReadShoppingResult(await Send(account.Token, HttpMethod.Post, $"{root}/meals",
            new { title = "Sopa del lunes", mealType = "Dinner", plannedFor = "2026-12-28", recipeId }));
        (await Send(account.Token, HttpMethod.Post, $"{root}/meals",
            new { title = "Fruta", mealType = "Lunch", plannedFor = "2026-12-28" })).EnsureSuccessStatusCode();
        (await Send(account.Token, HttpMethod.Post, $"{root}/meals",
            new { title = "Tostadas", mealType = "Breakfast", plannedFor = "2027-01-03" })).EnsureSuccessStatusCode();
        (await Send(account.Token, HttpMethod.Post, $"{root}/meals",
            new { title = "Cena que ya estaba", mealType = "Dinner", plannedFor = "2027-01-04" })).EnsureSuccessStatusCode();

        var save = new { weekStart = "2026-12-28", name = "Semana sencilla", idempotencyKey = "template-week" };
        Assert.Equal(HttpStatusCode.Forbidden, (await Send(outsider.Token, HttpMethod.Post, templatesPath, save)).StatusCode);
        var saved = await Task.WhenAll(Send(account.Token, HttpMethod.Post, templatesPath, save), Send(account.Token, HttpMethod.Post, templatesPath, save));
        var templateId = (await ReadShoppingResult(saved[0])).GetProperty("id").GetGuid();
        Assert.Equal(templateId, (await ReadShoppingResult(saved[1])).GetProperty("id").GetGuid());
        var originalId = original.GetProperty("id").GetGuid();
        (await Send(account.Token, HttpMethod.Delete, $"{root}/meals/{originalId}")).EnsureSuccessStatusCode();

        Assert.Equal(HttpStatusCode.Forbidden, (await Send(outsider.Token, HttpMethod.Get, templatesPath)).StatusCode);
        var templates = await ReadShoppingResult(await Send(account.Token, HttpMethod.Get, templatesPath));
        var template = Assert.Single(templates.EnumerateArray());
        var selections = template.GetProperty("entries").EnumerateArray().ToArray();
        Assert.Equal(3, selections.Length);
        var dinner = Assert.Single(selections, entry => entry.GetProperty("mealType").GetString() == "Dinner");
        var breakfast = Assert.Single(selections, entry => entry.GetProperty("dayOffset").GetInt32() == 6);
        Assert.Equal(3, dinner.GetProperty("servings").GetInt32());
        var entryIds = new[] { dinner.GetProperty("id").GetGuid(), breakfast.GetProperty("id").GetGuid() };
        var apply = new { templateId, weekStart = "2027-01-04", entryIds };
        Assert.Equal(HttpStatusCode.Forbidden, (await Send(outsider.Token, HttpMethod.Post, applyPath, apply)).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await Send(outsider.Token, HttpMethod.Post,
            $"/api/homes/{outsider.HomeId}/meals/apply-template", apply)).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await Send(account.Token, HttpMethod.Post, applyPath,
            new { apply.templateId, apply.weekStart, entryIds = new[] { entryIds[0], Guid.NewGuid() } })).StatusCode);

        var results = await Task.WhenAll(Send(account.Token, HttpMethod.Post, applyPath, apply), Send(account.Token, HttpMethod.Post, applyPath, apply));
        var applied = await Task.WhenAll(results.Select(ReadShoppingResult));
        Assert.Equal(2, applied.Sum(result => result.GetProperty("added").GetInt32()));
        var meals = await ReadShoppingResult(await Send(account.Token, HttpMethod.Get, $"{root}/meals"));
        var monday = meals.EnumerateArray().Where(meal => meal.GetProperty("plannedFor").GetString() == "2027-01-04").ToArray();
        Assert.Equal(2, monday.Length);
        var soup = Assert.Single(monday, meal => meal.GetProperty("title").GetString() == "Sopa del lunes");
        Assert.Equal(recipeId, soup.GetProperty("recipeId").GetGuid());
        Assert.Equal(3, soup.GetProperty("servings").GetInt32());
        Assert.Equal(JsonValueKind.Null, soup.GetProperty("cookedAt").ValueKind);
        Assert.Contains(meals.EnumerateArray(), meal => meal.GetProperty("plannedFor").GetString() == "2027-01-10" &&
            meal.GetProperty("title").GetString() == "Tostadas");

        (await Send(account.Token, HttpMethod.Delete, $"{root}/recipes/{recipeId}")).EnsureSuccessStatusCode();
        (await Send(account.Token, HttpMethod.Post, applyPath, new { templateId, weekStart = "2027-01-11", entryIds })).EnsureSuccessStatusCode();
        var updatedMeals = await ReadShoppingResult(await Send(account.Token, HttpMethod.Get, $"{root}/meals"));
        var soupWithoutRecipe = Assert.Single(updatedMeals.EnumerateArray(), meal => meal.GetProperty("plannedFor").GetString() == "2027-01-11");
        Assert.Equal("Sopa del lunes", soupWithoutRecipe.GetProperty("title").GetString());
        Assert.Equal(JsonValueKind.Null, soupWithoutRecipe.GetProperty("recipeId").ValueKind);
    }

    [Fact]
    public async Task RunOut_ClearsStockAndBatchesOnceAndRemembersTheUsualList()
    {
        var account = await CreateUserAndHome("run-out");
        var outsider = await CreateUserAndHome("run-out-outsider");
        var root = $"/api/homes/{account.HomeId}";
        var milk = await ReadShoppingResult(await Send(account.Token, HttpMethod.Post, $"{root}/products",
            new { name = "Leche", quantity = 0.8m, minimumQuantity = 0.5m, unit = "L" }));
        var milkPath = $"{root}/products/{milk.GetProperty("id").GetGuid()}";
        (await Send(account.Token, HttpMethod.Post, $"{milkPath}/batches",
            new { quantity = 0.3m, expiresOn = "2027-01-08", idempotencyKey = "milk-batch" })).EnsureSuccessStatusCode();
        var previewPath = $"{milkPath}/run-out-preview";
        var runOutPath = $"{milkPath}/run-out";
        Assert.Equal(HttpStatusCode.Forbidden, (await Send(outsider.Token, HttpMethod.Get, previewPath)).StatusCode);
        var preview = await ReadShoppingResult(await Send(account.Token, HttpMethod.Get, previewPath));
        Assert.Equal(1.1m, preview.GetProperty("stock").GetDecimal());
        Assert.Equal(0.5m, preview.GetProperty("suggestedQuantity").GetDecimal());
        Assert.Equal("Compra semanal", preview.GetProperty("defaultListName").GetString());
        Assert.Equal(JsonValueKind.Null, preview.GetProperty("pending").ValueKind);

        var outsiderList = await ReadShoppingResult(await Send(outsider.Token, HttpMethod.Post, $"/api/homes/{outsider.HomeId}/shopping-lists",
            new { name = "Lista de otro hogar" }));
        var body = new { expectedStock = 1.1m, buyQuantity = 0.5m, idempotencyKey = "milk-ran-out" };
        Assert.Equal(HttpStatusCode.Forbidden, (await Send(outsider.Token, HttpMethod.Post, runOutPath, body)).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await Send(account.Token, HttpMethod.Post, runOutPath,
            new { body.expectedStock, body.buyQuantity, body.idempotencyKey, destinationListId = outsiderList.GetProperty("id").GetGuid() })).StatusCode);
        var afterConflict = await ReadShoppingResult(await Send(account.Token, HttpMethod.Get, previewPath));
        Assert.Equal(1.1m, afterConflict.GetProperty("stock").GetDecimal());

        var both = await Task.WhenAll(Send(account.Token, HttpMethod.Post, runOutPath, body), Send(account.Token, HttpMethod.Post, runOutPath, body));
        var results = await Task.WhenAll(both.Select(ReadShoppingResult));
        Assert.Single(results, result => result.GetProperty("alreadyProcessed").GetBoolean());
        var shopping = $"{root}/shopping-lists";
        var all = await ReadShoppingResult(await Send(account.Token, HttpMethod.Get, shopping));
        var weekly = Assert.Single(all.EnumerateArray());
        Assert.Equal("Compra semanal", weekly.GetProperty("name").GetString());
        var milkPurchase = Assert.Single(weekly.GetProperty("items").EnumerateArray());
        Assert.Equal(0.5m, milkPurchase.GetProperty("quantity").GetDecimal());
        var stock = await ReadShoppingResult(await Send(account.Token, HttpMethod.Get, $"{root}/products"));
        Assert.Equal(0m, Assert.Single(stock.EnumerateArray()).GetProperty("quantity").GetDecimal());
        var batches = await ReadShoppingResult(await Send(account.Token, HttpMethod.Get, $"{milkPath}/batches"));
        Assert.Empty(batches.EnumerateArray());

        var weeklyPath = $"{shopping}/{weekly.GetProperty("id").GetGuid()}";
        (await Send(account.Token, HttpMethod.Patch, $"{weeklyPath}/items/{milkPurchase.GetProperty("id").GetGuid()}",
            new { isPurchased = true })).EnsureSuccessStatusCode();
        var pendingPreview = await ReadShoppingResult(await Send(account.Token, HttpMethod.Get, previewPath));
        Assert.True(pendingPreview.GetProperty("pending").GetProperty("isPurchased").GetBoolean());
        var alreadyPending = await ReadShoppingResult(await Send(account.Token, HttpMethod.Post, runOutPath,
            new { expectedStock = 0, idempotencyKey = "milk-already-pending" }));
        Assert.False(alreadyPending.GetProperty("added").GetBoolean());
        (await Send(account.Token, HttpMethod.Post, $"{weeklyPath}/receive", new { idempotencyKey = "receive-milk" })).EnsureSuccessStatusCode();
        Assert.True((await ReadShoppingResult(await Send(account.Token, HttpMethod.Post, runOutPath, body))).GetProperty("alreadyProcessed").GetBoolean());
        stock = await ReadShoppingResult(await Send(account.Token, HttpMethod.Get, $"{root}/products"));
        Assert.Equal(0.5m, Assert.Single(stock.EnumerateArray()).GetProperty("quantity").GetDecimal());

        var usual = await ReadShoppingResult(await Send(account.Token, HttpMethod.Post, shopping, new { name = "Mi recado" }));
        var usualId = usual.GetProperty("id").GetGuid();
        var cereal = await ReadShoppingResult(await Send(account.Token, HttpMethod.Post, $"{root}/products",
            new { name = "Cereales", quantity = 0, minimumQuantity = 0, unit = "unidad" }));
        var cerealPath = $"{root}/products/{cereal.GetProperty("id").GetGuid()}";
        (await Send(account.Token, HttpMethod.Post, $"{cerealPath}/run-out",
            new { expectedStock = 0, buyQuantity = 1, destinationListId = usualId, idempotencyKey = "use-mi-recado" })).EnsureSuccessStatusCode();
        var next = await ReadShoppingResult(await Send(account.Token, HttpMethod.Get, previewPath));
        Assert.Equal(usualId, next.GetProperty("usualListId").GetGuid());
        Assert.Equal(JsonValueKind.Null, next.GetProperty("pending").ValueKind);

        var tomatoes = await ReadShoppingResult(await Send(account.Token, HttpMethod.Post, $"{root}/products",
            new { name = "Tomates", quantity = 2, minimumQuantity = 0, unit = "unidad" }));
        var tomatoesPath = $"{root}/products/{tomatoes.GetProperty("id").GetGuid()}";
        (await Send(account.Token, HttpMethod.Post, $"{weeklyPath}/items",
            new { name = "tomates", quantity = 3, unit = "ud" })).EnsureSuccessStatusCode();
        var tomatoesPreview = await ReadShoppingResult(await Send(account.Token, HttpMethod.Get, $"{tomatoesPath}/run-out-preview"));
        Assert.Equal(usualId, tomatoesPreview.GetProperty("usualListId").GetGuid());
        Assert.Equal(weekly.GetProperty("id").GetGuid(), tomatoesPreview.GetProperty("pending").GetProperty("listId").GetGuid());
        var duplicate = await ReadShoppingResult(await Send(account.Token, HttpMethod.Post, $"{tomatoesPath}/run-out",
            new { expectedStock = 2, buyQuantity = 3, destinationListId = usualId, idempotencyKey = "tomatoes-already-in-weekly" }));
        Assert.False(duplicate.GetProperty("added").GetBoolean());
        var updatedLists = await ReadShoppingResult(await Send(account.Token, HttpMethod.Get, shopping));
        Assert.Single(updatedLists.EnumerateArray().SelectMany(list => list.GetProperty("items").EnumerateArray()),
            item => string.Equals(item.GetProperty("name").GetString(), "Tomates", StringComparison.OrdinalIgnoreCase));
    }

    [Fact]
    public async Task ReceiptImport_UpdatesStockAndRecordsOneExpenseAfterReview()
    {
        var account = await CreateUserAndHome("receipt-import");
        var outsider = await CreateUserAndHome("receipt-import-outsider");
        var root = $"/api/homes/{account.HomeId}";
        var purchasePath = $"{root}/shopping-lists";
        var importPath = $"{purchasePath}/receipt-imports";
        var stockPath = $"{root}/products";
        (await Send(account.Token, HttpMethod.Post, stockPath, new { name = "Arroz", quantity = 0.3m, minimumQuantity = 0, unit = "kg" }))
            .EnsureSuccessStatusCode();
        using var malformedPhoto = new HttpRequestMessage(HttpMethod.Post, $"{purchasePath}/receipt-scan");
        malformedPhoto.Headers.Authorization = new AuthenticationHeaderValue("Bearer", account.Token);
        using var multipart = new MultipartFormDataContent();
        multipart.Add(new ByteArrayContent("No es una imagen"u8.ToArray()), "file", "ticket.jpg");
        malformedPhoto.Content = multipart;
        using var scan = await fixture.Client.SendAsync(malformedPhoto);
        Assert.Equal(HttpStatusCode.BadRequest, scan.StatusCode);

        var receipt = new
        {
            merchant = "Mercado de prueba", occurredOn = "2026-12-29", totalPaid = 3.75m, creationKey = "same-receipt",
            lines = new[]
            {
                new { name = "Arroz", quantity = 500m, unit = "g", lineTotal = 1.50m },
                new { name = "Manzanas", quantity = 3m, unit = "unidad", lineTotal = 2.50m },
            },
        };
        Assert.Equal(HttpStatusCode.Forbidden, (await Send(outsider.Token, HttpMethod.Post, importPath, receipt)).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await Send(account.Token, HttpMethod.Post, importPath,
            new { receipt.merchant, receipt.occurredOn, receipt.totalPaid, receipt.creationKey, lines = Array.Empty<object>() })).StatusCode);
        var unchanged = await ReadShoppingResult(await Send(account.Token, HttpMethod.Get, stockPath));
        Assert.Equal(0.3m, Assert.Single(unchanged.EnumerateArray()).GetProperty("quantity").GetDecimal());
        var budgets = $"{root}/budget?month=2026-12";
        var budget = await ReadShoppingResult(await Send(account.Token, HttpMethod.Get, budgets));
        Assert.Empty(budget.GetProperty("entries").EnumerateArray());

        var submitted = await Task.WhenAll(Send(account.Token, HttpMethod.Post, importPath, receipt),
            Send(account.Token, HttpMethod.Post, importPath, receipt));
        var results = await Task.WhenAll(submitted.Select(ReadShoppingResult));
        Assert.Equal(results[0].GetProperty("id").GetGuid(), results[1].GetProperty("id").GetGuid());
        Assert.Equal(results[0].GetProperty("budgetEntryId").GetGuid(), results[1].GetProperty("budgetEntryId").GetGuid());
        var lists = await ReadShoppingResult(await Send(account.Token, HttpMethod.Get, purchasePath));
        var list = Assert.Single(lists.EnumerateArray());
        Assert.Equal("Ticket · Mercado de prueba", list.GetProperty("name").GetString());
        var products = list.GetProperty("items").EnumerateArray().ToArray();
        Assert.Equal(2, products.Length);
        Assert.All(products, item => Assert.True(item.GetProperty("isReceived").GetBoolean()));
        var storedStock = await ReadShoppingResult(await Send(account.Token, HttpMethod.Get, stockPath));
        var rice = Assert.Single(storedStock.EnumerateArray(), product => product.GetProperty("name").GetString() == "Arroz");
        Assert.Equal(0.8m, rice.GetProperty("quantity").GetDecimal());
        Assert.Equal(2, storedStock.GetArrayLength());
        budget = await ReadShoppingResult(await Send(account.Token, HttpMethod.Get, budgets));
        Assert.Equal(3.75m, budget.GetProperty("totalExpenses").GetDecimal());
        Assert.Single(budget.GetProperty("entries").EnumerateArray());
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
