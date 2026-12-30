import { mealTemplates } from "../mealTemplates";
import { productCatalog, normalizeShoppingName } from "../shoppingPresets";

test("cada receta base tiene una estimación por ración, ingredientes y preparación", () => {
  expect(mealTemplates.filter((recipe) => recipe.diet === "Vegan").length).toBeGreaterThan(10);
  for (const recipe of mealTemplates) {
    expect(recipe.kilocaloriesPerServing).toBeGreaterThan(0);
    expect(recipe.servings).toBeGreaterThan(0);
    expect(recipe.ingredients.every((ingredient) => ingredient.quantity > 0 && !!ingredient.unit)).toBe(true);
    expect(recipe.description).toMatch(/^1\. /);
  }
});

test("el catálogo compartido tiene nombres únicos y una sección amplia de bricolaje", () => {
  const keys = new Set(productCatalog.map((product) => normalizeShoppingName(product.name)));
  expect(keys.size).toBe(productCatalog.length);
  expect(productCatalog.length).toBeGreaterThan(400);
  expect(productCatalog.filter((product) => product.category === "Bricolaje y herramientas").length).toBeGreaterThan(50);
});
