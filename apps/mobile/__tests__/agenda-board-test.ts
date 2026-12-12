import {
  filterTasksByBoard,
  groupTasksByStatus,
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

  test("filtra las tareas de un tablero específico", () => {
    const tasks = [
      { id: "one", boardId: "routine" },
      { id: "two", boardId: "cleaning" },
      { id: "three", boardId: null },
    ];

    expect(filterTasksByBoard(tasks, "routine")).toEqual([tasks[0]]);
    expect(filterTasksByBoard(tasks, "unassigned")).toEqual([tasks[2]]);
    expect(filterTasksByBoard(tasks, "all")).toHaveLength(3);
  });

  test("separa las tareas en las cuatro listas de estado", () => {
    const tasks = [
      { id: "one", status: "Pending" },
      { id: "two", status: "InProgress" },
      { id: "three", status: "Completed" },
      { id: "four", status: "Unknown" },
    ];

    const lists = groupTasksByStatus(tasks);

    expect(lists.map((list) => list.status)).toEqual([
      "Pending",
      "InProgress",
      "Postponed",
      "Completed",
    ]);
    expect(lists[0].tasks).toEqual([tasks[0], tasks[3]]);
    expect(lists[1].tasks).toEqual([tasks[1]]);
    expect(lists[2].tasks).toEqual([]);
    expect(lists[3].tasks).toEqual([tasks[2]]);
  });
});
