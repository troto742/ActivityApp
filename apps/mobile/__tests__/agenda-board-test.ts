import {
  moveAgendaStatus,
  normalizeAgendaStatus,
} from "../agendaBoard";

describe("tablero de agenda", () => {
  test("trata un estado desconocido como pendiente", () => {
    expect(normalizeAgendaStatus(undefined)).toBe("Pending");
    expect(normalizeAgendaStatus("Desconocido")).toBe("Pending");
  });

  test("mueve las tareas entre columnas sin salir de los extremos", () => {
    expect(moveAgendaStatus("Pending", 1)).toBe("InProgress");
    expect(moveAgendaStatus("InProgress", 1)).toBe("Postponed");
    expect(moveAgendaStatus("Postponed", 1)).toBe("Completed");
    expect(moveAgendaStatus("Completed", 1)).toBe("Completed");
    expect(moveAgendaStatus("Pending", -1)).toBe("Pending");
    expect(moveAgendaStatus("Completed", -1)).toBe("Postponed");
  });
});
