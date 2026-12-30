using Microsoft.EntityFrameworkCore;

namespace HomeManager.Api;

internal sealed record SaveMealTemplateRequest(string Name, DateOnly? WeekStart, string IdempotencyKey);
internal sealed record ApplyMealTemplateRequest(Guid TemplateId, DateOnly? WeekStart, Guid[] EntryIds);

internal static class MealTemplates
{
    public static async Task<IResult> List(AppDbContext db, Guid homeId)
    {
        var templates = await db.MealTemplates.AsNoTracking().Where(template => template.HomeId == homeId)
            .OrderByDescending(template => template.CreatedAt)
            .Select(template => new
            {
                template.Id, template.Name,
                entries = template.Entries.OrderBy(entry => entry.DayOffset).ThenBy(entry => entry.Title)
                    .Select(entry => new { entry.Id, entry.Title, entry.MealType, entry.DayOffset, entry.Servings }).ToList(),
            }).ToListAsync();
        return Results.Ok(templates);
    }

    public static async Task<IResult> Save(AppDbContext db, Guid homeId, Guid userId, SaveMealTemplateRequest input)
    {
        var name = input.Name?.Trim() ?? "";
        var key = input.IdempotencyKey?.Trim() ?? "";
        if (input.WeekStart is not DateOnly start || !MenuWeek.IsWeekStart(start))
            return Results.BadRequest(new { message = "Indica el lunes de la semana que quieres guardar." });
        if (name.Length is < 1 or > 120 || key.Length is < 1 or > 100)
            return Results.BadRequest(new { message = "Indica un nombre válido para la plantilla." });

        await using var transaction = await db.Database.BeginTransactionAsync();
        await db.Database.ExecuteSqlInterpolatedAsync($"SELECT 1 FROM \"Homes\" WHERE \"Id\" = {homeId} FOR UPDATE");
        var existing = await db.MealTemplates.AsNoTracking().Where(template => template.HomeId == homeId && template.CreationKey == key)
            .Select(template => new { template.Id, template.Name }).SingleOrDefaultAsync();
        if (existing is not null) return Results.Ok(existing);

        var meals = await MenuWeek.InWeek(db, homeId, start).AsNoTracking().Take(1001).ToListAsync();
        if (meals.Count is < 1 or > 1000)
            return Results.BadRequest(new { message = meals.Count == 0 ? "La semana está vacía." : "La semana supera los 1000 platos por plantilla." });
        var ids = meals.Select(meal => meal.RecipeId).OfType<Guid>().Distinct().ToArray();
        var servingsByRecipe = await db.Recipes.Where(recipe => recipe.HomeId == homeId && ids.Contains(recipe.Id))
            .ToDictionaryAsync(recipe => recipe.Id, recipe => recipe.Servings);

        var template = new MealTemplate
        {
            HomeId = homeId, CreatedById = userId, Name = name, CreationKey = key,
            Entries = meals.Select(meal =>
            {
                var recipeId = meal.RecipeId.GetValueOrDefault();
                var hasRecipe = servingsByRecipe.TryGetValue(recipeId, out var servings);
                return new MealTemplateEntry
                {
                    Title = meal.Title, MealType = meal.MealType, DayOffset = meal.PlannedFor.DayNumber - start.DayNumber,
                    RecipeId = hasRecipe ? recipeId : null, Servings = meal.Servings ?? (hasRecipe ? servings : null),
                };
            }).ToList(),
        };
        db.MealTemplates.Add(template);
        await db.SaveChangesAsync();
        await transaction.CommitAsync();
        return Results.Ok(new { template.Id, template.Name });
    }

    public static async Task<IResult> Apply(AppDbContext db, Guid homeId, Guid userId, ApplyMealTemplateRequest input)
    {
        if (input.WeekStart is not DateOnly start || !MenuWeek.IsWeekStart(start))
            return Results.BadRequest(new { message = "Elige una semana de destino válida." });
        if (input.EntryIds is not { Length: > 0 and <= 1000 } || input.EntryIds.Distinct().Count() != input.EntryIds.Length)
            return Results.BadRequest(new { message = "Selecciona los platos que quieres añadir." });

        await using var transaction = await db.Database.BeginTransactionAsync();
        await db.Database.ExecuteSqlInterpolatedAsync($"SELECT 1 FROM \"Homes\" WHERE \"Id\" = {homeId} FOR UPDATE");
        var template = await db.MealTemplates.AsNoTracking()
            .Include(template => template.Entries.Where(entry => input.EntryIds.Contains(entry.Id)))
            .SingleOrDefaultAsync(template => template.Id == input.TemplateId && template.HomeId == homeId);
        if (template is null) return Results.NotFound(new { message = "No se encontró la plantilla." });
        if (template.Entries.Count != input.EntryIds.Length)
            return Results.BadRequest(new { message = "Algún plato seleccionado no pertenece a la plantilla." });

        var alreadyApplied = (await MenuWeek.InWeek(db, homeId, start)
            .Where(meal => meal.TemplateEntryId.HasValue && input.EntryIds.Contains(meal.TemplateEntryId.Value))
            .Select(meal => meal.TemplateEntryId!.Value).ToListAsync()).ToHashSet();
        var additions = template.Entries.Where(entry => !alreadyApplied.Contains(entry.Id)).Select(entry => new MealPlanEntry
        {
            HomeId = homeId, CreatedById = userId, Title = entry.Title, MealType = entry.MealType,
            PlannedFor = start.AddDays(entry.DayOffset), RecipeId = entry.RecipeId, Servings = entry.Servings, TemplateEntryId = entry.Id,
        }).ToArray();
        db.Meals.AddRange(additions);
        await db.SaveChangesAsync();
        await transaction.CommitAsync();
        return Results.Ok(new { added = additions.Length, alreadyApplied = alreadyApplied.Count });
    }
}
