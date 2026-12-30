using Microsoft.EntityFrameworkCore;

namespace HomeManager.Api;

internal sealed record CopyMealWeekRequest(DateOnly SourceWeek, DateOnly TargetWeek);
internal sealed record MenuWeekDraftRow(string Id, decimal Quantity, decimal? ExpectedQuantity);
internal sealed record SaveMenuWeekDraftRequest(DateOnly WeekStart, string Name, string IdempotencyKey, MenuWeekDraftRow[] Items);

internal static class MenuWeek
{
    public static async Task<IResult> Copy(AppDbContext db, Guid homeId, Guid userId, CopyMealWeekRequest input)
    {
        if (!await IsMember(db, homeId, userId)) return Results.Forbid();
        if (!IsWeekStart(input.SourceWeek) || !IsWeekStart(input.TargetWeek) || input.SourceWeek == input.TargetWeek)
            return Results.BadRequest(new { message = "Elige dos semanas distintas que empiecen en lunes." });

        await using var transaction = await db.Database.BeginTransactionAsync();
        await db.Database.ExecuteSqlInterpolatedAsync($"SELECT 1 FROM \"Homes\" WHERE \"Id\" = {homeId} FOR UPDATE");
        var source = await InWeek(db, homeId, input.SourceWeek).AsNoTracking().ToListAsync();
        var copiedIds = (await InWeek(db, homeId, input.TargetWeek)
            .Where(meal => meal.CopiedFromMealId != null).Select(meal => meal.CopiedFromMealId).ToListAsync()).ToHashSet();
        var days = input.TargetWeek.DayNumber - input.SourceWeek.DayNumber;
        var copies = source.Where(meal => !copiedIds.Contains(meal.Id)).Select(meal => new MealPlanEntry
        {
            HomeId = homeId, CreatedById = userId, Title = meal.Title, MealType = meal.MealType,
            PlannedFor = meal.PlannedFor.AddDays(days), RecipeId = meal.RecipeId, Servings = meal.Servings,
            CopiedFromMealId = meal.Id,
        }).ToArray();
        db.Meals.AddRange(copies);
        await db.SaveChangesAsync();
        await transaction.CommitAsync();
        return Results.Ok(new { copied = copies.Length, alreadyCopied = source.Count - copies.Length });
    }

    public static async Task<IResult> Preview(AppDbContext db, Guid homeId, Guid userId, DateOnly weekStart)
    {
        if (!await IsMember(db, homeId, userId)) return Results.Forbid();
        if (!IsWeekStart(weekStart)) return InvalidWeek();
        var draft = await BuildDraft(db, homeId, weekStart);
        return Results.Ok(new
        {
            items = draft.Items.Where(item => item.Quantity > 0),
            coveredItems = draft.Items.Where(item => item.Quantity == 0),
            mealsWithoutIngredients = draft.MealsWithoutIngredients,
            ingredientCount = draft.Items.Length,
        });
    }

    public static async Task<IResult> SaveDraft(AppDbContext db, Guid homeId, Guid userId, SaveMenuWeekDraftRequest input)
    {
        if (!await IsMember(db, homeId, userId)) return Results.Forbid();
        if (!IsWeekStart(input.WeekStart)) return InvalidWeek();
        var name = input.Name?.Trim() ?? "";
        var key = input.IdempotencyKey?.Trim() ?? "";
        if (name.Length is < 1 or > 120 || key.Length is < 1 or > 100)
            return Results.BadRequest(new { message = "Indica un nombre válido para la lista." });
        if (input.Items is not { Length: > 0 and <= 1000 } ||
            input.Items.Any(row => row is null || string.IsNullOrEmpty(row.Id) || row.Quantity is <= 0 or > 100_000) ||
            input.Items.Select(row => row.Id).Distinct().Count() != input.Items.Length)
            return Results.BadRequest(new { message = "Selecciona ingredientes distintos con cantidades mayores que cero." });

        await using var transaction = await db.Database.BeginTransactionAsync();
        await db.Database.ExecuteSqlInterpolatedAsync($"SELECT 1 FROM \"Homes\" WHERE \"Id\" = {homeId} FOR UPDATE");
        var existing = await db.ShoppingLists.AsNoTracking().Where(list => list.HomeId == homeId && list.CreationKey == key)
            .Select(list => new { list.Id, list.Name }).SingleOrDefaultAsync();
        if (existing is not null) return Results.Ok(existing);

        var draft = await BuildDraft(db, homeId, input.WeekStart);
        var ingredients = draft.Items.ToDictionary(item => item.Id);
        if (input.Items.Any(row => !ingredients.ContainsKey(row.Id)))
            return Results.Conflict(new { message = "Los ingredientes del menú cambiaron. Abre otra vez el borrador para revisarlo." });
        if (input.Items.Any(row => ingredients[row.Id].Quantity == 0 ||
            (row.ExpectedQuantity is decimal expected && expected != ingredients[row.Id].Quantity)))
            return Results.Conflict(new { message = "El inventario o las compras cambiaron. Vuelve a calcular los faltantes para evitar duplicados." });

        var list = new ShoppingList
        {
            HomeId = homeId, Name = name, CreatedById = userId, CreationKey = key,
            Items = input.Items.Select(row =>
            {
                var ingredient = ingredients[row.Id];
                return new ShoppingListItem
                {
                    Name = ingredient.Name, Unit = ingredient.Unit, Category = ingredient.Category,
                    Quantity = row.Quantity, ProductId = ingredient.ProductId, AddedById = userId,
                };
            }).ToList(),
        };
        db.ShoppingLists.Add(list);
        await db.SaveChangesAsync();
        await transaction.CommitAsync();
        return Results.Created($"/api/homes/{homeId}/shopping-lists/{list.Id}", new { list.Id, list.Name });
    }

    private static async Task<(DraftItem[] Items, int MealsWithoutIngredients)> BuildDraft(AppDbContext db, Guid homeId, DateOnly start)
    {
        var meals = await InWeek(db, homeId, start).AsNoTracking().Where(meal => meal.CookedAt == null).ToListAsync();
        // Read both sources in one statement so a concurrent receipt is counted only once.
        var products = db.Products.Where(product => product.HomeId == homeId)
            .Select(product => new
            {
                ProductId = (Guid?)product.Id, product.Name, product.Unit, product.Quantity, Category = (string?)product.Category,
                ListId = (Guid?)null, ListName = (string?)null, IsPurchased = false,
            });
        var purchaseItems = db.ShoppingListItems.Where(item => item.ShoppingList.HomeId == homeId && !item.IsReceived)
            .Select(item => new
            {
                item.ProductId, item.Name, item.Unit, item.Quantity, item.Category,
                ListId = (Guid?)item.ShoppingListId, ListName = (string?)item.ShoppingList.Name, item.IsPurchased,
            });
        var coverage = await products.Concat(purchaseItems).ToListAsync();
        var inventory = new MenuIngredients.Inventory(coverage.Where(row => row.ListId is null).Select(row => new Product
        {
            Id = row.ProductId!.Value, Name = row.Name, Unit = row.Unit, Quantity = row.Quantity, Category = row.Category ?? "Otros",
        }).ToArray());
        var (needs, skipped) = await MenuIngredients.ForMeals(db, homeId, meals, inventory);
        var pendingByIngredient = coverage.Where(row => row.ListId.HasValue)
            .ToLookup(row => inventory.MatchShoppingItem(row.ProductId, row.Name, row.Unit));
        var items = needs.Select(need =>
        {
            var lists = pendingByIngredient[need.Match].GroupBy(row => (row.ListId, row.ListName))
                .Select(group => new PendingList(group.Key.ListName!,
                    group.Where(row => !row.IsPurchased).Sum(row => MenuIngredients.ConvertMatchedQuantity(row.Quantity, row.Unit, need.Unit)),
                    group.Where(row => row.IsPurchased).Sum(row => MenuIngredients.ConvertMatchedQuantity(row.Quantity, row.Unit, need.Unit))))
                .OrderBy(row => row.Name, StringComparer.CurrentCultureIgnoreCase).ToArray();
            var pending = lists.Sum(list => list.ToBuy + list.AwaitingReceipt);
            var shortfall = Math.Max(0, Math.Round(need.Required - need.Available - pending, 12));
            return new DraftItem(need.Id, need.Name, need.Unit, decimal.Ceiling(shortfall * 1_000_000) / 1_000_000,
                Math.Round(need.Required, 6), need.Available, need.ProductId, need.Category, lists);
        }).ToArray();
        return (items, skipped);
    }

    internal static IQueryable<MealPlanEntry> InWeek(AppDbContext db, Guid homeId, DateOnly start)
    {
        var end = start.AddDays(6);
        return db.Meals.Where(meal => meal.HomeId == homeId && meal.PlannedFor >= start && meal.PlannedFor <= end);
    }

    internal static bool IsWeekStart(DateOnly date) =>
        date.DayOfWeek == DayOfWeek.Monday && date.DayNumber <= DateOnly.MaxValue.DayNumber - 6;

    private static IResult InvalidWeek() => Results.BadRequest(new { message = "Indica el lunes de una semana válida." });

    private static Task<bool> IsMember(AppDbContext db, Guid homeId, Guid userId) =>
        db.HomeMembers.AnyAsync(member => member.HomeId == homeId && member.UserId == userId);

    private sealed record PendingList(string Name, decimal ToBuy, decimal AwaitingReceipt);
    private sealed record DraftItem(string Id, string Name, string Unit, decimal Quantity, decimal Required, decimal Available,
        Guid? ProductId, string? Category, PendingList[] PendingLists);
}
