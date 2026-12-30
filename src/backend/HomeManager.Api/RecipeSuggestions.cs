using Microsoft.EntityFrameworkCore;

namespace HomeManager.Api;

internal sealed record RecipeSuggestionIngredient(string Name, string Unit, decimal Quantity);
internal sealed record RecipeSuggestionIdea(string Name, int Servings, RecipeSuggestionIngredient[] Ingredients);
internal sealed record RecipeSuggestionsRequest(RecipeSuggestionIdea[] Ideas);

internal static class RecipeSuggestions
{
    public static async Task<IResult> List(AppDbContext db, Guid homeId, RecipeSuggestionsRequest input, Func<string, DateOnly> homeDate)
    {
        if (input.Ideas is not { Length: <= 100 } || input.Ideas.Any(idea => idea is null ||
            string.IsNullOrWhiteSpace(idea.Name) || idea.Name.Length > 120 || idea.Servings is < 1 or > 100 ||
            idea.Ingredients is not { Length: > 0 and <= 100 } || idea.Ingredients.Any(ingredient => ingredient is null ||
                string.IsNullOrWhiteSpace(ingredient.Name) || ingredient.Name.Length > 120 ||
                string.IsNullOrWhiteSpace(ingredient.Unit) || ingredient.Unit.Length > 40 ||
                ingredient.Quantity is <= 0 or > 100_000)))
            return Results.BadRequest(new { message = "Revisa los nombres y cantidades de las recetas base." });

        var timeZone = await db.Homes.Where(home => home.Id == homeId).Select(home => home.TimeZone).SingleAsync();
        var today = homeDate(timeZone);
        var limit = today.AddDays(7);
        var products = await db.Products.AsNoTracking().Where(product => product.HomeId == homeId)
            .Include(product => product.Batches.Where(batch => batch.HomeId == homeId && batch.Quantity > 0 && batch.ExpiresOn <= limit))
            .ToListAsync();
        var stock = products.ToDictionary(product => product.Id, product => new Stock(
            Math.Max(0, product.Quantity - product.Batches.Where(batch => batch.ExpiresOn < today).Sum(batch => batch.Quantity)),
            product.Batches.Where(batch => batch.ExpiresOn >= today).Select(batch => (DateOnly?)batch.ExpiresOn).Min()));
        var inventory = new MenuIngredients.Inventory(products);
        var recipes = await db.Recipes.AsNoTracking().Where(recipe => recipe.HomeId == homeId && recipe.Ingredients.Any())
            .Include(recipe => recipe.Ingredients).ToListAsync();
        var savedNames = recipes.Select(recipe => recipe.Name.Trim()).ToHashSet(StringComparer.OrdinalIgnoreCase);
        var ideas = input.Ideas.DistinctBy(idea => idea.Name.Trim(), StringComparer.OrdinalIgnoreCase)
            .Where(idea => !savedNames.Contains(idea.Name.Trim()))
            .Select(idea => new Candidate(null, idea.Name, idea.Servings, idea.Ingredients.Select(ingredient => new RecipeIngredient
            {
                Name = ingredient.Name.Trim(), Unit = ingredient.Unit.Trim(), Quantity = ingredient.Quantity,
            }).ToArray()));
        var candidates = recipes.Select(recipe => new Candidate(recipe.Id, recipe.Name, Math.Max(1, recipe.Servings), recipe.Ingredients))
            .Concat(ideas);
        var suggestions = candidates.Select(candidate => Check(candidate, inventory, stock))
            .Where(result => result.Missing.Length <= 3 && result.HasAnyStock)
            .OrderBy(result => result.Missing.Length > 0)
            .ThenBy(result => result.Expiring.Select(item => item.ExpiresOn).DefaultIfEmpty(DateOnly.MaxValue).Min())
            .ThenBy(result => result.Missing.Length).ThenBy(result => result.Name, StringComparer.CurrentCultureIgnoreCase);
        return Results.Ok(suggestions.Select(result => new { result.RecipeId, result.Name, result.Missing, result.Expiring }));
    }

    private static Suggestion Check(Candidate candidate, MenuIngredients.Inventory inventory, IReadOnlyDictionary<Guid, Stock> stock)
    {
        var needs = inventory.NeedsFor([new MenuIngredients.Portion(candidate.Ingredients, candidate.Servings, candidate.Servings)]);
        var missing = new List<MissingIngredient>();
        var expiring = new List<ExpiringIngredient>();
        var hasStock = false;
        foreach (var need in needs)
        {
            var available = need.ProductId is Guid id ? stock[id] : default;
            hasStock |= available.Quantity > 0;
            var shortfall = Math.Round(need.Required - available.Quantity, 12);
            if (shortfall > 0)
                missing.Add(new MissingIngredient(need.Name, need.Unit, decimal.Ceiling(shortfall * 1_000_000) / 1_000_000));
            if (available.Quantity > 0 && available.ExpiresOn is DateOnly expiresOn)
                expiring.Add(new ExpiringIngredient(need.Name, expiresOn));
        }
        return new Suggestion(candidate.RecipeId, candidate.Name, missing.ToArray(),
            expiring.OrderBy(item => item.ExpiresOn).ToArray(), hasStock);
    }

    private sealed record Candidate(Guid? RecipeId, string Name, int Servings, IReadOnlyList<RecipeIngredient> Ingredients);
    private readonly record struct Stock(decimal Quantity, DateOnly? ExpiresOn);
    private sealed record Suggestion(Guid? RecipeId, string Name, MissingIngredient[] Missing, ExpiringIngredient[] Expiring, bool HasAnyStock);
    private sealed record MissingIngredient(string Name, string Unit, decimal Quantity);
    private sealed record ExpiringIngredient(string Name, DateOnly ExpiresOn);
}
