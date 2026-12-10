import {
  mealSlots,
  mealWeekDates,
  normalizeMealType,
  shiftMealDate,
} from "../mealPlanner";

describe("planificador de menú", () => {
  test("incluye las cuatro comidas solicitadas", () => {
    expect(mealSlots.map((slot) => slot.label)).toEqual([
      "Desayuno",
      "Almuerzo",
      "Merienda",
      "Cena",
    ]);
  });

  test("acepta nombres históricos en español", () => {
    expect(normalizeMealType("Cena")).toBe("Dinner");
    expect(normalizeMealType("Comida")).toBe("Lunch");
  });

  test("calcula una semana completa de lunes a domingo", () => {
    expect(mealWeekDates("2026-12-10")).toEqual([
      "2026-12-07",
      "2026-12-08",
      "2026-12-09",
      "2026-12-10",
      "2026-12-11",
      "2026-12-12",
      "2026-12-13",
    ]);
    expect(shiftMealDate("2026-12-31", 1)).toBe("2027-01-01");
  });
});
