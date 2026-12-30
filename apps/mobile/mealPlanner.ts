export const mealSlots = [
  { type: "Breakfast", label: "Desayuno" },
  { type: "Lunch", label: "Almuerzo" },
  { type: "Snack", label: "Merienda" },
  { type: "Dinner", label: "Cena" },
] as const;

export type MealSlotType = (typeof mealSlots)[number]["type"];

export function normalizeMealType(value: string): MealSlotType | undefined {
  const normalized = value.trim().toLocaleLowerCase("es-ES");
  if (normalized === "breakfast" || normalized === "desayuno")
    return "Breakfast";
  if (
    normalized === "lunch" ||
    normalized === "almuerzo" ||
    normalized === "comida"
  )
    return "Lunch";
  if (normalized === "snack" || normalized === "merienda") return "Snack";
  if (normalized === "dinner" || normalized === "cena") return "Dinner";
  return undefined;
}

export function shiftMealDate(dateKey: string, days: number) {
  const date = new Date(`${dateKey}T12:00:00`);
  date.setDate(date.getDate() + days);
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0"),
  ].join("-");
}

export function mealWeekDates(dateKey: string) {
  const date = new Date(`${dateKey}T12:00:00`);
  const mondayOffset = (date.getDay() + 6) % 7;
  const monday = shiftMealDate(dateKey, -mondayOffset);
  return Array.from({ length: 7 }, (_, index) => shiftMealDate(monday, index));
}

export function mealWeekLabel(start: string) {
  const format = (date: string) => new Date(`${date}T12:00:00`).toLocaleDateString("es-ES", {
    day: "numeric", month: "short",
  });
  return `${format(start)} – ${format(shiftMealDate(start, 6))}`;
}
