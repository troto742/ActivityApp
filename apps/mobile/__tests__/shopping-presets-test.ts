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
        "Despensa vegana",
        "Alimentación general",
      ]),
    );
    expect(shoppingFoodPresets.flatMap((group) => group.items)).toEqual(
      expect.arrayContaining(["Tomates", "Tofu", "Bebida vegetal", "Pan"]),
    );
  });

  test("detectan productos repetidos sin depender de mayúsculas o acentos", () => {
    expect(hasShoppingItem(["CALABACÍN"], "calabacin")).toBe(true);
    expect(hasShoppingItem(["Leche"], "Bebida vegetal")).toBe(false);
    expect(normalizeShoppingName("  Plátanos ")).toBe("platanos");
  });
});
