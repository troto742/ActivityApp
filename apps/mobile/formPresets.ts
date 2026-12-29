import { shoppingFoodPresets } from "./shoppingPresets";

export const commonUnits = ["unidad", "kg", "g", "L", "ml", "paquete", "caja", "botella", "lata", "cucharada", "cucharadita", "taza"];
export const homeLocations = ["Cocina", "Baño", "Salón", "Dormitorio", "Entrada", "Lavadero", "Garaje", "Trastero", "Terraza", "Jardín"];
export const stockLocations = ["Despensa", "Nevera", "Congelador", "Armario de limpieza", "Lavadero", "Garaje", "Trastero", "Baño"];
export const commonTimes = ["07:00", "08:00", "09:00", "10:00", "12:00", "14:00", "16:00", "17:00", "18:00", "19:00", "20:00", "21:00", "22:00"];
export const commonEvents = ["Cita médica", "Reunión escolar", "Cumpleaños", "Visita familiar", "Entrenamiento", "Entrega a domicilio", "Visita del técnico", "Vacaciones"];
export const shoppingListNames = ["Compra semanal", "Supermercado", "Frutería", "Limpieza", "Mascotas", "Farmacia", "Ferretería", "Compra del mes"];
export const commonIssues = ["Fuga de agua", "Desagüe atascado", "Luz que no funciona", "Enchufe averiado", "Electrodoméstico averiado", "Puerta o ventana atascada", "Humedad", "Problema de Internet"];
export const documentTitles = ["Seguro del hogar", "Contrato de alquiler", "Factura de luz", "Factura de agua", "Factura de gas", "Garantía", "Manual de instrucciones", "Recibo de comunidad"];


const nonFoodCategories: Record<string, string> = {
  "Limpieza del hogar": "Limpieza",
  "Jardín": "Huerto y jardín",
  "Papelería": "Papelería",
  "Comida para perro": "Mascotas",
};

export const productPresets = shoppingFoodPresets.flatMap((group) => {
  const category = nonFoodCategories[group.title] ?? "Alimentación";
  return group.items.map((name) => ({ name, category }));
});
export const pantryIngredients = productPresets.filter((product) => product.category === "Alimentación").map((product) => product.name);
