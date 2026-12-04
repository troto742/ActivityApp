import {
  hasShoppingItem,
  normalizeShoppingName,
  shoppingFoodPresets,
} from "../shoppingPresets";

describe("sugerencias rápidas de compra", () => {
  test("incluyen verduras, opciones veganas y alimentación general", () => {
    expect(shoppingFoodPresets.map((group) => group.title)).toEqual(
      expect.arrayContaining([
        "Verduras y hortalizas",
        "Proteínas veganas",
        "Carne y pescado",
        "Despensa vegana",
        "Alimentación general",
        "Limpieza del hogar",
      ]),
    );
    expect(shoppingFoodPresets.flatMap((group) => group.items)).toEqual(
      expect.arrayContaining([
        "Tomates",
        "Tofu",
        "Pechuga de pollo",
        "Bebida vegetal",
        "Pan",
        "Detergente para ropa",
        "Limpiador de baño",
      ]),
    );
  });

  test("detectan productos repetidos sin depender de mayúsculas o acentos", () => {
    expect(hasShoppingItem(["CALABACÍN"], "calabacin")).toBe(true);
    expect(hasShoppingItem(["Leche"], "Bebida vegetal")).toBe(false);
    expect(normalizeShoppingName("  Plátanos ")).toBe("platanos");
  });
});
