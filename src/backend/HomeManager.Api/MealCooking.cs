using System.Data;
using Microsoft.EntityFrameworkCore;

namespace HomeManager.Api;

internal sealed record CookMealRow(string Id, decimal Quantity);
internal sealed record CookMealRequest(CookMealRow[] Items);

internal static class MealCooking
{
    public static async Task<IResult> Preview(AppDbContext db, Guid homeId, Guid mealId, Func<string, DateOnly> homeDate)
    {
        var meal = await db.Meals.AsNoTracking().SingleOrDefaultAsync(meal => meal.HomeId == homeId && meal.Id == mealId);
        if (meal is null) return Results.NotFound();
        if (meal.CookedAt is not null) return Results.Ok(new { meal.CookedAt, items = Array.Empty<CookingNeed>() });
        var (items, _) = await LoadStock(db, meal, homeDate);
        return Results.Ok(new { meal.CookedAt, items });
    }

    public static async Task<IResult> Confirm(AppDbContext db, Guid homeId, Guid mealId, Guid userId,
        CookMealRequest input, Func<string, DateOnly> homeDate)
    {
        if (input.Items is not { Length: <= 1000 } ||
            input.Items.Any(row => row is null || string.IsNullOrEmpty(row.Id) || row.Quantity is <= 0 or > 100_000) ||
            input.Items.Select(row => row.Id).Distinct().Count() != input.Items.Length)
            return Results.BadRequest(new { message = "Revisa las cantidades y selecciona cada ingrediente una sola vez." });

        await using var transaction = await db.Database.BeginTransactionAsync(IsolationLevel.Serializable);
        await db.Database.ExecuteSqlInterpolatedAsync(
            $"SELECT 1 FROM \"Meals\" WHERE \"HomeId\" = {homeId} AND \"Id\" = {mealId} FOR UPDATE");
        var meal = await db.Meals.SingleOrDefaultAsync(meal => meal.HomeId == homeId && meal.Id == mealId);
        if (meal is null) return Results.NotFound();
        if (meal.CookedAt is not null) return Results.Ok(new { meal.CookedAt, alreadyCooked = true });

        if (input.Items.Length > 0)
        {
            var (items, stock) = await LoadStock(db, meal, homeDate);
            var byId = items.ToDictionary(item => item.Id);
            if (input.Items.Any(row => !byId.TryGetValue(row.Id, out var item) || item.ProductId is null || row.Quantity > item.Available))
                return Results.Conflict(new { message = "El stock o los ingredientes cambiaron. Vuelve a revisar las cantidades." });

            var productIds = input.Items.Select(row => byId[row.Id].ProductId!.Value).ToArray();
            var products = await db.Products.Where(product => product.HomeId == homeId && productIds.Contains(product.Id))
                .ToDictionaryAsync(product => product.Id);
            foreach (var row in input.Items)
            {
                var product = products[byId[row.Id].ProductId!.Value];
                var quantityLeft = row.Quantity;
                foreach (var batch in stock[product.Id])
                {
                    if (quantityLeft == 0) break;
                    var used = Math.Min(batch.Quantity, quantityLeft);
                    batch.Quantity -= used;
                    quantityLeft -= used;
                }
                product.Quantity -= row.Quantity;
                db.InventoryMovements.Add(new InventoryMovement
                {
                    HomeId = homeId, ProductId = product.Id, CreatedById = userId,
                    QuantityDelta = -row.Quantity, ResultingQuantity = product.Quantity,
                    Reason = "MealConsumption", IdempotencyKey = $"meal:{meal.Id}:{product.Id}",
                });
            }
        }

        var cookedAt = DateTimeOffset.UtcNow;
        meal.CookedAt = cookedAt.AddTicks(-(cookedAt.Ticks % TimeSpan.TicksPerMicrosecond));
        await db.SaveChangesAsync();
        await transaction.CommitAsync();
        return Results.Ok(new { meal.CookedAt, alreadyCooked = false });
    }

    private static async Task<(CookingNeed[] Items, ILookup<Guid, InventoryBatch> UsableBatches)> LoadStock(
        AppDbContext db, MealPlanEntry meal, Func<string, DateOnly> homeDate)
    {
        var (needs, _) = await MenuIngredients.ForMeals(db, meal.HomeId, [meal]);
        var ids = needs.Select(need => need.ProductId).OfType<Guid>().ToArray();
        var timeZone = await db.Homes.Where(home => home.Id == meal.HomeId).Select(home => home.TimeZone).SingleAsync();
        var today = homeDate(timeZone);
        var batches = await db.InventoryBatches
            .Where(batch => batch.HomeId == meal.HomeId && ids.Contains(batch.ProductId) && batch.Quantity > 0)
            .OrderBy(batch => batch.ExpiresOn).ThenBy(batch => batch.CreatedAt).ThenBy(batch => batch.Id).ToListAsync();
        var expired = batches.Where(batch => batch.ExpiresOn < today).ToLookup(batch => batch.ProductId);
        var items = needs.Select(need =>
        {
            var available = need.ProductId is Guid id
                ? Math.Max(0, need.Available - expired[id].Sum(batch => batch.Quantity))
                : 0;
            var required = Math.Round(need.Required, 6);
            return new CookingNeed(need.Id, need.Name, need.Unit, required, available, need.ProductId);
        }).ToArray();
        return (items, batches.Where(batch => batch.ExpiresOn >= today).ToLookup(batch => batch.ProductId));
    }

    private sealed record CookingNeed(string Id, string Name, string Unit, decimal Required, decimal Available, Guid? ProductId);
}
