export type ShoppingPresetGroup = {
  title: string;
  items: readonly string[];
};

export const shoppingFoodPresets: readonly ShoppingPresetGroup[] = [
  {
    title: "Verduras y hortalizas",
    items: [
      "Tomates",
      "Cebollas",
      "Patatas",
      "Zanahorias",
      "Ajos",
      "Pimientos",
      "Calabacín",
      "Berenjena",
      "Brócoli",
      "Coliflor",
      "Espinacas",
      "Lechuga",
      "Pepino",
      "Champiñones",
      "Judías verdes",
      "Aguacates",
    ],
  },
  {
    title: "Frutas",
    items: [
      "Manzanas",
      "Plátanos",
      "Naranjas",
      "Mandarinas",
      "Peras",
      "Limones",
      "Fresas",
      "Uvas",
      "Kiwis",
      "Fruta de temporada",
    ],
  },
  {
    title: "Proteínas veganas",
    items: [
      "Tofu",
      "Tempeh",
      "Seitán",
      "Hummus",
      "Garbanzos",
      "Lentejas",
      "Alubias",
      "Edamame",
      "Soja texturizada",
      "Hamburguesas vegetales",
    ],
  },
  {
    title: "Despensa vegana",
    items: [
      "Bebida vegetal",
      "Yogur vegetal",
      "Queso vegetal",
      "Levadura nutricional",
      "Tahini",
      "Crema de cacahuete",
      "Semillas de chía",
      "Frutos secos",
      "Salsa de soja",
      "Tomate triturado",
      "Leche de coco",
      "Caldo vegetal",
    ],
  },
  {
    title: "Alimentación general",
    items: [
      "Pan",
      "Arroz",
      "Pasta",
      "Harina",
      "Avena",
      "Aceite de oliva",
      "Sal",
      "Café",
      "Té",
      "Huevos",
      "Leche",
      "Queso",
      "Conservas",
      "Cereales",
    ],
  },
];

export function normalizeShoppingName(value: string) {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toLocaleLowerCase("es-ES");
}

export function hasShoppingItem(items: readonly string[], candidate: string) {
  const normalizedCandidate = normalizeShoppingName(candidate);
  return items.some(
    (item) => normalizeShoppingName(item) === normalizedCandidate,
  );
}
