using System.Text.Json;
using Microsoft.EntityFrameworkCore;

namespace HomeManager.Api;

internal static class MenuIngredients
{
    internal readonly record struct MatchKey(Guid? ProductId, string Name, string UnitKind);
    internal sealed record Need(string Id, string Name, string Unit, decimal Required, decimal Available, Guid? ProductId,
        string? Category, MatchKey Match);

    public static async Task<(Need[] Items, int MealsWithoutIngredients)> ForMeals(AppDbContext db, Guid homeId,
        IReadOnlyList<MealPlanEntry> meals, Inventory? inventory = null)
    {
        var recipeIds = meals.Select(meal => meal.RecipeId).OfType<Guid>().Distinct().ToArray();
        var recipes = await db.Recipes.AsNoTracking().Include(recipe => recipe.Ingredients)
            .Where(recipe => recipe.HomeId == homeId && recipeIds.Contains(recipe.Id)).ToDictionaryAsync(recipe => recipe.Id);
        inventory ??= new Inventory(await db.Products.AsNoTracking().Where(product => product.HomeId == homeId).ToListAsync());
        var portions = new List<Portion>();
        var skipped = 0;
        foreach (var meal in meals)
        {
            if (meal.RecipeId is not Guid recipeId || !recipes.TryGetValue(recipeId, out var recipe) || recipe.Ingredients.Count == 0)
            {
                skipped++;
                continue;
            }
            var baseServings = Math.Max(1, recipe.Servings);
            portions.Add(new Portion(recipe.Ingredients, baseServings, meal.Servings ?? baseServings));
        }
        return (inventory.NeedsFor(portions), skipped);
    }

    internal sealed record Portion(IReadOnlyList<RecipeIngredient> Ingredients, int BaseServings, int Servings);

    internal sealed class Inventory(IReadOnlyCollection<Product> products)
    {
        private readonly Dictionary<Guid, Product> byId = products.ToDictionary(product => product.Id);
        private readonly ILookup<(string, string), Product> byNameAndUnit =
            products.ToLookup(product => (Key(product.Name), UnitInfo(product.Unit).Kind));

        public Need[] NeedsFor(IEnumerable<Portion> portions) =>
            portions.SelectMany(portion => portion.Ingredients.Select(ingredient => Match(ingredient, portion)))
                .GroupBy(row => row.Match)
                .Select(group =>
                {
                    var first = group.OrderBy(row => row.Ingredient.Id).First();
                    var product = first.Product;
                    var name = product?.Name ?? first.Ingredient.Name;
                    var unit = product?.Unit ?? first.Ingredient.Unit;
                    var required = group.Sum(row => row.BaseQuantity) / UnitInfo(unit).Factor;
                    var available = product?.Quantity ?? 0;
                    var productId = group.Key.ProductId;
                    var id = JsonSerializer.Serialize(new[] { productId?.ToString() ?? group.Key.Name, Key(unit), productId.HasValue ? "product" : "ingredient" });
                    return new Need(id, name, unit, required, available, productId, product?.Category, group.Key);
                }).OrderBy(item => item.Name, StringComparer.CurrentCultureIgnoreCase).ThenBy(item => item.Unit).ToArray();

        private Requirement Match(RecipeIngredient ingredient, Portion portion)
        {
            var (kind, factor) = UnitInfo(ingredient.Unit);
            var nameKey = Key(ingredient.Name);
            var product = FindProduct(ingredient.ProductId, nameKey, kind);
            return new Requirement(ingredient, product, MakeKey(product, nameKey, kind),
                ingredient.Quantity * portion.Servings * factor / portion.BaseServings);
        }

        public MatchKey MatchShoppingItem(Guid? productId, string name, string unit)
        {
            var nameKey = Key(name);
            var kind = UnitInfo(unit).Kind;
            return MakeKey(FindProduct(productId, nameKey, kind), nameKey, kind);
        }

        private Product? FindProduct(Guid? productId, string nameKey, string kind)
        {
            if (productId is Guid id && byId.TryGetValue(id, out var linked) && UnitInfo(linked.Unit).Kind == kind)
                return linked;
            var candidates = byNameAndUnit[(nameKey, kind)];
            return candidates.Count() == 1 ? candidates.First() : null;
        }

        private static MatchKey MakeKey(Product? product, string nameKey, string kind) =>
            new(product?.Id, product is null ? nameKey : "", kind);
    }

    public static decimal ConvertMatchedQuantity(decimal quantity, string from, string to) =>
        quantity * UnitInfo(from).Factor / UnitInfo(to).Factor;

    public static bool UnitsAreCompatible(string first, string second) => UnitInfo(first).Kind == UnitInfo(second).Kind;

    private static string Key(string value) => value.Trim().ToUpperInvariant();

    private static (string Kind, decimal Factor) UnitInfo(string unit) => Key(unit) switch
    {
        "KG" => ("mass", 1000),
        "G" => ("mass", 1),
        "L" => ("volume", 1000),
        "ML" => ("volume", 1),
        "UNIDAD" or "UNIDADES" or "UNIT" or "UNITS" or "UD" or "UDS" => ("count", 1),
        var key => (key, 1),
    };

    private sealed record Requirement(RecipeIngredient Ingredient, Product? Product, MatchKey Match, decimal BaseQuantity);
}
