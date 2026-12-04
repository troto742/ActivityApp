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
    title: "Carne y pescado",
    items: [
      "Pollo entero",
      "Pechuga de pollo",
      "Muslos de pollo",
      "Pavo",
      "Carne picada",
      "Filetes de ternera",
      "Carne para guisar",
      "Lomo de cerdo",
      "Chuletas de cerdo",
      "Costillas",
      "Hamburguesas",
      "Jamón cocido",
      "Jamón serrano",
      "Embutido",
      "Salmón",
      "Merluza",
      "Atún",
      "Bacalao",
      "Gambas",
      "Pescado de temporada",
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
  {
    title: "Limpieza del hogar",
    items: [
      "Detergente para ropa",
      "Suavizante",
      "Quitamanchas",
      "Lavavajillas a mano",
      "Pastillas para lavavajillas",
      "Sal para lavavajillas",
      "Abrillantador para lavavajillas",
      "Limpiador multiusos",
      "Desinfectante",
      "Lejía",
      "Limpiacristales",
      "Limpiador de baño",
      "Antical",
      "Limpiador de WC",
      "Fregasuelos",
      "Desengrasante de cocina",
      "Limpiahornos",
      "Bolsas de basura",
      "Papel de cocina",
      "Papel higiénico",
      "Bayetas",
      "Estropajos",
      "Esponjas",
      "Guantes de limpieza",
      "Plumero",
      "Recambio de fregona",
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
