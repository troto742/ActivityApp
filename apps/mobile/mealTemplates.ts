import type { MealSlotType } from "./mealPlanner";
import { normalizeShoppingName } from "./shoppingPresets";

type Ingredient = readonly [quantity: number, unit: string, name: string];
type TemplateRow = readonly [name: string, minutes: number, ingredients: readonly Ingredient[], preparation: string];
export const recipeDiets = {
  Vegan: "Veganas",
  Vegetarian: "Vegetarianas",
  Fish: "Pescado",
  Meat: "Carne",
} as const;
export type RecipeDiet = keyof typeof recipeDiets;

const templates: Record<MealSlotType, readonly TemplateRow[]> = {
  Breakfast: [
    ["Tostadas con tomate", 10, [[4, "rebanada", "Pan"], [2, "unidad", "Tomates"], [15, "ml", "Aceite de oliva"]],
      "Tuesta el pan. Ralla el tomate, repártelo sobre las tostadas y termina con el aceite."],
    ["Yogur con fruta", 5, [[250, "g", "Yogur natural"], [1, "unidad", "Manzanas"], [1, "unidad", "Plátanos"]],
      "Corta la fruta, repártela en dos cuencos y añade el yogur."],
    ["Avena con plátano", 12, [[80, "g", "Avena"], [350, "ml", "Leche"], [2, "unidad", "Plátanos"]],
      "Cuece la avena en la leche a fuego suave, removiendo hasta que espese. Sirve con plátano en rodajas."],
    ["Huevos revueltos", 10, [[4, "unidad", "Huevos"], [10, "ml", "Aceite de oliva"], [4, "rebanada", "Pan"]],
      "Bate los huevos. Cocínalos a fuego suave removiendo hasta que cuajen y sírvelos sobre el pan tostado."],
    ["Tostadas con aguacate", 10, [[4, "rebanada", "Pan"], [1, "unidad", "Aguacates"], [0.5, "unidad", "Limones"]],
      "Machaca el aguacate con el zumo de limón y repártelo sobre el pan tostado."],
    ["Avena nocturna con manzana", 10, [[90, "g", "Avena"], [300, "ml", "Bebida de soja sin azúcar"], [1, "unidad", "Manzanas"], [20, "g", "Semillas de chía"], [2, "g", "Canela"]],
      "Reparte la avena, la chía y la canela en dos recipientes. Añade la bebida de soja y remueve. Refrigera tapado de 6 a 8 horas. Trocea la manzana y añádela al servir."],
    ["Tostadas de hummus y pepino", 10, [[4, "rebanada", "Pan"], [120, "g", "Hummus"], [0.5, "unidad", "Pepino"], [1, "unidad", "Tomates"]],
      "Tuesta el pan y unta el hummus. Corta el pepino y el tomate en láminas. Reparte las verduras y sirve enseguida."],
  ],
  Lunch: [
    ["Lentejas estofadas", 45, [[160, "g", "Lentejas"], [1, "unidad", "Cebollas"], [2, "unidad", "Zanahorias"], [1, "unidad", "Patatas"], [700, "ml", "Caldo vegetal"]],
      "Sofríe la cebolla y la zanahoria picadas. Añade las lentejas, la patata y el caldo. Cocina a fuego lento hasta que las lentejas estén tiernas, añadiendo agua si hace falta."],
    ["Arroz con verduras", 30, [[160, "g", "Arroz"], [1, "unidad", "Pimientos"], [1, "unidad", "Zanahorias"], [0.5, "unidad", "Calabacín"], [350, "ml", "Caldo vegetal"]],
      "Saltea las verduras troceadas. Añade el arroz y el caldo y cocina hasta que el arroz esté tierno."],
    ["Pasta con tomate", 25, [[180, "g", "Pasta"], [300, "g", "Tomate triturado"], [1, "diente", "Ajos"], [15, "ml", "Aceite de oliva"]],
      "Dora el ajo en el aceite, añade el tomate y deja reducir. Cuece la pasta y mézclala con la salsa."],
    ["Pollo al horno", 45, [[400, "g", "Pechuga de pollo"], [350, "g", "Patatas"], [1, "unidad", "Cebollas"], [20, "ml", "Aceite de oliva"]],
      "Asa las patatas y la cebolla en rodajas con el aceite. Añade el pollo y hornea hasta que esté completamente cocinado."],
    ["Ensalada de garbanzos", 15, [[300, "g", "Garbanzos cocidos"], [2, "unidad", "Tomates"], [1, "unidad", "Pepino"], [20, "ml", "Aceite de oliva"], [0.5, "unidad", "Limones"]],
      "Escurre los garbanzos y mézclalos con el tomate y el pepino troceados. Aliña con aceite y limón."],
    ["Merluza con patatas", 35, [[350, "g", "Merluza"], [400, "g", "Patatas"], [1, "unidad", "Cebollas"], [20, "ml", "Aceite de oliva"]],
      "Asa las patatas y la cebolla en rodajas con aceite. Añade la merluza al final y hornea hasta que esté cocinada."],
    ["Curry de garbanzos y espinacas", 30, [[300, "g", "Garbanzos cocidos"], [200, "ml", "Leche de coco"], [200, "g", "Tomate triturado"], [100, "g", "Espinacas"], [120, "g", "Arroz basmati"], [1, "unidad", "Cebollas"], [6, "g", "Curry en polvo"]],
      "Cuece el arroz siguiendo las indicaciones del paquete. Pocha la cebolla en una sartén con un poco de agua y añade el curry. Incorpora el tomate, la leche de coco y los garbanzos escurridos. Cocina 15 minutos a fuego medio. Añade las espinacas durante los últimos 3 minutos y sirve sobre el arroz."],
    ["Chili de alubias y maíz", 30, [[350, "g", "Alubias cocidas"], [150, "g", "Maíz dulce"], [400, "g", "Tomate triturado"], [1, "unidad", "Pimientos"], [1, "unidad", "Cebollas"], [15, "ml", "Aceite de oliva"], [4, "g", "Comino"]],
      "Corta la cebolla y el pimiento y saltéalos en el aceite durante 8 minutos. Añade el comino y el tomate. Incorpora las alubias y el maíz escurridos. Cocina destapado hasta que la salsa espese, unos 15 minutos."],
    ["Ensalada de quinoa y edamame", 25, [[120, "g", "Quinoa"], [160, "g", "Edamame"], [1, "unidad", "Pepino"], [150, "g", "Tomates"], [20, "ml", "Aceite de oliva"], [1, "unidad", "Limones"]],
      "Enjuaga y cuece la quinoa y déjala templar. Cuece el edamame siguiendo el paquete y escurre. Pica el tomate y el pepino. Mezcla todos los ingredientes y aliña con aceite y zumo de limón."],
    ["Bowl de salmón con arroz", 30, [[300, "g", "Salmón"], [140, "g", "Arroz"], [150, "g", "Brócoli"], [1, "unidad", "Zanahorias"], [15, "ml", "Salsa de soja"], [10, "ml", "Aceite de oliva"]],
      "Cuece el arroz y reserva. Corta el brócoli y la zanahoria y cocínalos al vapor hasta que estén tiernos. Dora el salmón en aceite y termina la cocción. Reparte arroz, verduras y salmón en dos cuencos y añade la soja."],
  ],
  Snack: [
    ["Fruta y yogur", 5, [[2, "unidad", "Peras"], [250, "g", "Yogur natural"]],
      "Lava y trocea las peras. Sírvelas con el yogur."],
    ["Bocadillo", 5, [[2, "unidad", "Panecillos"], [80, "g", "Jamón cocido"], [60, "g", "Queso"]],
      "Abre los panecillos, reparte el jamón y el queso y sírvelos fríos o tostados."],
    ["Tostada con queso", 8, [[4, "rebanada", "Pan"], [80, "g", "Queso"], [1, "unidad", "Tomates"]],
      "Tuesta el pan y cúbrelo con queso y tomate en rodajas."],
    ["Frutos secos", 2, [[30, "g", "Almendras"], [30, "g", "Nueces"]],
      "Mezcla las almendras y las nueces y reparte la mezcla en dos porciones."],
    ["Batido de plátano", 5, [[2, "unidad", "Plátanos"], [350, "ml", "Leche"], [20, "g", "Avena"]],
      "Tritura todos los ingredientes hasta obtener un batido homogéneo. Sirve frío."],
    ["Dip de alubias y crudités", 12, [[240, "g", "Alubias cocidas"], [2, "unidad", "Zanahorias"], [1, "unidad", "Pepino"], [20, "ml", "Aceite de oliva"], [0.5, "unidad", "Limones"]],
      "Escurre las alubias. Tritúralas con el aceite y el zumo de limón, añadiendo un poco de agua si hace falta. Corta las zanahorias y el pepino en bastones. Sirve las verduras con el dip."],
  ],
  Dinner: [
    ["Tortilla de patatas", 35, [[400, "g", "Patatas"], [4, "unidad", "Huevos"], [1, "unidad", "Cebollas"], [40, "ml", "Aceite de oliva"]],
      "Pocha las patatas y la cebolla en rodajas. Escurre, mezcla con los huevos batidos y cuaja la tortilla por ambos lados."],
    ["Crema de verduras", 30, [[300, "g", "Calabacín"], [150, "g", "Zanahorias"], [150, "g", "Patatas"], [500, "ml", "Caldo vegetal"]],
      "Cuece las verduras troceadas en el caldo. Tritura hasta que la crema quede fina."],
    ["Sopa", 20, [[650, "ml", "Caldo vegetal"], [70, "g", "Fideos"], [1, "unidad", "Zanahorias"]],
      "Calienta el caldo con la zanahoria cortada fina. Añade los fideos y cocina según el paquete."],
    ["Ensalada completa", 15, [[150, "g", "Lechuga"], [2, "unidad", "Tomates"], [2, "unidad", "Huevos"], [80, "g", "Atún en conserva"], [20, "ml", "Aceite de oliva"]],
      "Cuece los huevos. Lava y corta las verduras y sírvelas con el huevo, el atún escurrido y el aceite."],
    ["Pescado a la plancha", 15, [[350, "g", "Merluza"], [1, "unidad", "Limones"], [15, "ml", "Aceite de oliva"], [1, "diente", "Ajos"]],
      "Cocina los filetes en una plancha caliente con aceite. Añade ajo picado y limón al servir."],
    ["Verduras al horno", 40, [[1, "unidad", "Berenjena"], [1, "unidad", "Calabacín"], [1, "unidad", "Pimientos"], [1, "unidad", "Cebollas"], [25, "ml", "Aceite de oliva"]],
      "Trocea las verduras, mézclalas con el aceite y ásalas a 200 °C hasta que estén tiernas y doradas."],
    ["Tofu salteado con verduras y fideos", 25, [[250, "g", "Tofu"], [140, "g", "Fideos de arroz"], [150, "g", "Brócoli"], [1, "unidad", "Pimientos"], [25, "ml", "Salsa de soja"], [15, "ml", "Aceite de girasol"]],
      "Cuece los fideos y escúrrelos. Seca y corta el tofu en dados y dóralo en el aceite. Añade el pimiento y el brócoli troceados. Saltea 5 minutos y termina mezclando los fideos con la salsa de soja."],
    ["Tacos de alubias y aguacate", 20, [[4, "unidad", "Tortillas de trigo"], [260, "g", "Alubias cocidas"], [1, "unidad", "Aguacates"], [2, "unidad", "Tomates"], [0.5, "unidad", "Limones"], [3, "g", "Pimentón"]],
      "Escurre y calienta las alubias con el pimentón y dos cucharadas de agua. Pica el tomate y corta el aguacate. Calienta las tortillas en una sartén seca. Rellena con las alubias y verduras y termina con zumo de limón."],
    ["Shakshuka con garbanzos", 30, [[4, "unidad", "Huevos"], [220, "g", "Garbanzos cocidos"], [400, "g", "Tomate triturado"], [1, "unidad", "Pimientos"], [1, "unidad", "Cebollas"], [15, "ml", "Aceite de oliva"], [4, "g", "Comino"]],
      "Sofríe la cebolla y el pimiento troceados. Añade el comino, el tomate y los garbanzos escurridos y cocina 12 minutos. Abre cuatro huecos en la salsa y casca los huevos. Tapa y cocina hasta que las claras cuajen."],
    ["Fajitas de pollo y pimientos", 25, [[300, "g", "Pechuga de pollo"], [4, "unidad", "Tortillas de trigo"], [2, "unidad", "Pimientos"], [1, "unidad", "Cebollas"], [15, "ml", "Aceite de oliva"], [4, "g", "Pimentón"]],
      "Corta el pollo y las verduras en tiras. Dora el pollo en aceite hasta que esté completamente cocinado. Añade verduras y pimentón y saltea hasta que las verduras estén tiernas. Calienta las tortillas y rellénalas."],
  ],
};

// Approximate kcal per serving for the listed quantities. Generic ingredients use
// representative values from USDA FoodData Central (https://fdc.nal.usda.gov/).
const nutrition: Record<string, readonly [RecipeDiet, number]> = {
  "Tostadas con tomate": ["Vegan", 220], "Yogur con fruta": ["Vegetarian", 175],
  "Avena con plátano": ["Vegetarian", 340], "Huevos revueltos": ["Vegetarian", 345],
  "Tostadas con aguacate": ["Vegan", 285], "Avena nocturna con manzana": ["Vegan", 305],
  "Tostadas de hummus y pepino": ["Vegan", 260], "Lentejas estofadas": ["Vegan", 395],
  "Arroz con verduras": ["Vegan", 340], "Pasta con tomate": ["Vegan", 425],
  "Pollo al horno": ["Meat", 490], "Ensalada de garbanzos": ["Vegan", 365],
  "Merluza con patatas": ["Fish", 410], "Curry de garbanzos y espinacas": ["Vegan", 710],
  "Chili de alubias y maíz": ["Vegan", 390], "Ensalada de quinoa y edamame": ["Vegan", 440],
  "Bowl de salmón con arroz": ["Fish", 625], "Fruta y yogur": ["Vegetarian", 175],
  "Bocadillo": ["Meat", 350], "Tostada con queso": ["Vegetarian", 335],
  "Frutos secos": ["Vegan", 185], "Batido de plátano": ["Vegetarian", 230],
  "Dip de alubias y crudités": ["Vegan", 275], "Tortilla de patatas": ["Vegetarian", 485],
  "Crema de verduras": ["Vegan", 145], "Sopa": ["Vegan", 175],
  "Ensalada completa": ["Fish", 255], "Pescado a la plancha": ["Fish", 215],
  "Verduras al horno": ["Vegan", 205], "Tofu salteado con verduras y fideos": ["Vegan", 495],
  "Tacos de alubias y aguacate": ["Vegan", 540], "Shakshuka con garbanzos": ["Vegetarian", 465],
  "Fajitas de pollo y pimientos": ["Meat", 510],
};

function toRecipe([name, preparationMinutes, ingredients, description]: TemplateRow) {
  const [diet, kilocaloriesPerServing] = nutrition[name];
  return {
    name,
    preparationMinutes,
    description: description.split(/\. +(?=[A-ZÁÉÍÓÚ])/u).map((step, index) =>
      `${index + 1}. ${step.endsWith(".") ? step : step + "."}`).join("\n\n"),
    servings: 2,
    diet,
    kilocaloriesPerServing,
    ingredients: ingredients.map(([quantity, unit, ingredient]) => ({ name: ingredient, quantity, unit })),
  };
}
export type MealTemplate = ReturnType<typeof toRecipe>;
export const mealTemplates = Object.values(templates).flatMap((rows) => rows.map(toRecipe));
export const mealTemplateNames = (type: MealSlotType) => templates[type].map(([name]) => name);
export const findMealTemplate = (name: string) => mealTemplates.find((recipe) => normalizeShoppingName(recipe.name) === normalizeShoppingName(name));
