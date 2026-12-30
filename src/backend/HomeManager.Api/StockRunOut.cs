using System.Data;
using Microsoft.EntityFrameworkCore;

namespace HomeManager.Api;

internal sealed record RunOutRequest(decimal ExpectedStock, decimal? BuyQuantity, Guid? DestinationListId, string IdempotencyKey);

internal static class StockRunOut
{
    private const string DefaultListName = "Compra semanal";
    private const string Reason = "RunOut";

    public static async Task<IResult> Preview(AppDbContext db, Guid homeId, Guid productId)
    {
        var product = await db.Products.AsNoTracking().SingleOrDefaultAsync(product => product.HomeId == homeId && product.Id == productId);
        if (product is null) return Results.NotFound();
        var preferredId = await db.Homes.Where(home => home.Id == homeId).Select(home => home.UsualShoppingListId).SingleOrDefaultAsync();
        var lists = await ListChoices(db, homeId);
        var preferred = UsualList(lists, preferredId);
        var pending = await FindPending(db, product, preferred?.Id);
        return Results.Ok(new
        {
            product.Name, product.Unit, stock = product.Quantity,
            suggestedQuantity = product.MinimumQuantity > 0 ? Math.Min(product.MinimumQuantity, 100_000) : 1,
            lists, usualListId = preferred?.Id, defaultListName = DefaultListName, pending,
        });
    }

    public static async Task<IResult> Confirm(AppDbContext db, Guid homeId, Guid productId, Guid userId, RunOutRequest input)
    {
        var key = input.IdempotencyKey?.Trim() ?? "";
        if (key.Length is < 1 or > 100 || input.ExpectedStock < 0 || input.BuyQuantity is <= 0 or > 100_000)
            return Results.BadRequest(new { message = "Revisa las cantidades de inventario y de compra." });
        if (await WasProcessed(db, homeId, productId, key)) return AlreadyProcessed();

        await using var transaction = await db.Database.BeginTransactionAsync(IsolationLevel.Serializable);
        await db.Database.ExecuteSqlInterpolatedAsync($"SELECT 1 FROM \"Homes\" WHERE \"Id\" = {homeId} FOR UPDATE");
        if (await WasProcessed(db, homeId, productId, key)) return AlreadyProcessed();
        var product = await db.Products.SingleOrDefaultAsync(product => product.HomeId == homeId && product.Id == productId);
        if (product is null) return Results.NotFound();
        if (product.Quantity != input.ExpectedStock) return ReviewAgain();
        var home = await db.Homes.SingleOrDefaultAsync(home => home.Id == homeId);
        if (home is null) return Results.NotFound();

        var lists = await ListChoices(db, homeId);
        var usual = UsualList(lists, home.UsualShoppingListId);
        var pending = await FindPending(db, product, usual?.Id);
        var added = pending is null;
        if (added)
        {
            if (input.BuyQuantity is not decimal quantity) return ReviewAgain();
            var destination = input.DestinationListId.HasValue ? lists.FirstOrDefault(list => list.Id == input.DestinationListId) : usual;
            if (input.DestinationListId.HasValue && destination is null) return ReviewAgain();
            if (destination is null)
            {
                var created = new ShoppingList { HomeId = homeId, CreatedById = userId, Name = DefaultListName };
                db.ShoppingLists.Add(created);
                destination = new ListChoice(created.Id, created.Name);
            }
            home.UsualShoppingListId = destination.Id;
            db.ShoppingListItems.Add(new ShoppingListItem
            {
                ShoppingListId = destination.Id, ProductId = product.Id, Name = product.Name, Category = product.Category,
                Unit = product.Unit, Quantity = quantity, AddedById = userId,
            });
            pending = new PendingPurchase(destination.Id, destination.Name, false);
        }

        var previousStock = product.Quantity;
        await db.InventoryBatches.Where(batch => batch.HomeId == homeId && batch.ProductId == product.Id && batch.Quantity > 0)
            .ExecuteUpdateAsync(setters => setters.SetProperty(batch => batch.Quantity, 0m));
        product.Quantity = 0;
        db.InventoryMovements.Add(new InventoryMovement
        {
            HomeId = homeId, ProductId = product.Id, CreatedById = userId, QuantityDelta = -previousStock,
            ResultingQuantity = 0, Reason = Reason, IdempotencyKey = MovementKey(product.Id, key),
        });
        await db.SaveChangesAsync();
        await transaction.CommitAsync();
        return Results.Ok(new { alreadyProcessed = false, added, pending });
    }

    public static Task<bool> WasProcessed(AppDbContext db, Guid homeId, Guid productId, string? key) =>
        db.InventoryMovements.AnyAsync(movement => movement.HomeId == homeId && movement.ProductId == productId &&
            movement.Reason == Reason && movement.IdempotencyKey == MovementKey(productId, key == null ? "" : key.Trim()));

    public static IResult ReviewAgain() => Results.Conflict(new { message = "El stock o la compra cambiaron. Actualiza y revisa antes de confirmar." });
    public static IResult AlreadyProcessed() => Results.Ok(new { alreadyProcessed = true });

    private static string MovementKey(Guid productId, string key) => $"run-out:{productId}:{key}";

    private static Task<List<ListChoice>> ListChoices(AppDbContext db, Guid homeId) =>
        db.ShoppingLists.AsNoTracking().Where(list => list.HomeId == homeId)
            .OrderByDescending(list => list.CreatedAt).ThenBy(list => list.Id)
            .Select(list => new ListChoice(list.Id, list.Name)).ToListAsync();

    private static ListChoice? UsualList(IReadOnlyList<ListChoice> lists, Guid? preferredId) =>
        lists.FirstOrDefault(list => list.Id == preferredId) ??
        lists.FirstOrDefault(list => string.Equals(list.Name.Trim(), DefaultListName, StringComparison.OrdinalIgnoreCase));

    private static async Task<PendingPurchase?> FindPending(AppDbContext db, Product product, Guid? preferredId)
    {
        var nameKey = product.Name.Trim().ToUpperInvariant();
        var candidates = await db.ShoppingListItems.AsNoTracking()
            .Where(item => item.ShoppingList.HomeId == product.HomeId && !item.IsReceived &&
                (item.ProductId == product.Id || (item.ProductId == null && item.Name.Trim().ToUpper() == nameKey)))
            .OrderByDescending(item => item.ShoppingListId == preferredId).ThenByDescending(item => item.IsPurchased)
            .ThenByDescending(item => item.ShoppingList.CreatedAt).ThenBy(item => item.Id)
            .Select(item => new { item.ShoppingListId, item.ShoppingList.Name, item.IsPurchased, item.Unit }).ToListAsync();
        var match = candidates.FirstOrDefault(item => MenuIngredients.UnitsAreCompatible(product.Unit, item.Unit));
        return match is null ? null : new PendingPurchase(match.ShoppingListId, match.Name, match.IsPurchased);
    }

    private sealed record ListChoice(Guid Id, string Name);
    private sealed record PendingPurchase(Guid ListId, string ListName, bool IsPurchased);
}
