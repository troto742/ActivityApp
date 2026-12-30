using System.Data;
using Microsoft.EntityFrameworkCore;

namespace HomeManager.Api;

internal sealed record ReviewedReceiptLine(string Name, decimal Quantity, string Unit, decimal LineTotal);
internal sealed record ConfirmReceiptImportRequest(string? Merchant, DateOnly? OccurredOn, decimal TotalPaid,
    string CreationKey, ReviewedReceiptLine[] Lines);

internal static class ReceiptImports
{
    public static async Task<IResult> Confirm(AppDbContext db, Guid homeId, Guid userId,
        ConfirmReceiptImportRequest input, Func<ShoppingListItem, string, Task> receive)
    {
        var key = input.CreationKey?.Trim() ?? "";
        var merchant = input.Merchant?.Trim() ?? "";
        if (key.Length is < 1 or > 100 || merchant.Length > 90 || input.OccurredOn is not DateOnly date ||
            date.Year is < 2000 or > 2100 || input.TotalPaid <= 0 || !ValidMoney(input.TotalPaid))
            return Results.BadRequest(new { message = "Revisa la fecha, el comercio y el total pagado." });
        if (input.Lines is not { Length: > 0 and <= 100 } ||
            input.Lines.Any(line => line is null || string.IsNullOrWhiteSpace(line.Name) || line.Name.Trim().Length > 120 ||
                string.IsNullOrWhiteSpace(line.Unit) || line.Unit.Trim().Length > 30 || line.Quantity is <= 0 or > 100_000 ||
                !ValidMoney(line.LineTotal)))
            return Results.BadRequest(new { message = "Revisa el nombre, la unidad, la cantidad y el importe de los productos." });

        var previous = await Find(db, homeId, key);
        if (previous is not null) return Result(previous);
        await using var transaction = await db.Database.BeginTransactionAsync(IsolationLevel.Serializable);
        await db.Database.ExecuteSqlInterpolatedAsync($"SELECT 1 FROM \"Homes\" WHERE \"Id\" = {homeId} FOR UPDATE");
        previous = await Find(db, homeId, key);
        if (previous is not null) return Result(previous);
        var name = merchant.Length == 0 ? $"Ticket · {date:dd/MM/yyyy}" : $"Ticket · {merchant}";
        var list = new ShoppingList { HomeId = homeId, CreatedById = userId, Name = name };
        db.ShoppingLists.Add(list);
        var expense = new BudgetEntry
        {
            HomeId = homeId, CreatedById = userId, Type = "Expense", Category = "Alimentación y supermercado",
            Description = name, OccurredOn = date, Amount = input.TotalPaid,
        };
        db.BudgetEntries.Add(expense);
        var receipt = new ShoppingReceiptImport
        {
            HomeId = homeId, CreatedById = userId, CreationKey = key, ListId = list.Id,
            BudgetEntryId = expense.Id, TotalPaid = input.TotalPaid,
        };
        foreach (var line in input.Lines)
        {
            var item = new ShoppingListItem
            {
                Name = line.Name.Trim(), Unit = line.Unit.Trim(), Quantity = line.Quantity, ActualPrice = line.LineTotal,
                AddedById = userId, IsPurchased = true,
            };
            list.Items.Add(item);
            await receive(item, $"receipt-import:{receipt.Id}:{item.Id}");
        }
        db.ShoppingReceiptImports.Add(receipt);
        await db.SaveChangesAsync();
        await transaction.CommitAsync();
        return Results.Created($"/api/homes/{homeId}/shopping-lists/{list.Id}", new { list.Id, receipt.BudgetEntryId, receipt.TotalPaid });
    }

    public static Task<ShoppingReceiptImport?> Find(AppDbContext db, Guid homeId, string? key) =>
        db.ShoppingReceiptImports.AsNoTracking().SingleOrDefaultAsync(receipt => receipt.HomeId == homeId && receipt.CreationKey == key);

    public static IResult Result(ShoppingReceiptImport receipt) =>
        Results.Ok(new { Id = receipt.ListId, receipt.BudgetEntryId, receipt.TotalPaid });

    private static bool ValidMoney(decimal value) => value is >= 0 and <= 100_000 && decimal.Round(value, 2) == value;
}
