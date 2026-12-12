export const agendaBoardStatuses = [
  "Pending",
  "InProgress",
  "Postponed",
  "Completed",
] as const;

export type AgendaBoardStatus = (typeof agendaBoardStatuses)[number];

export function normalizeAgendaStatus(status?: string): AgendaBoardStatus {
  return agendaBoardStatuses.includes(status as AgendaBoardStatus)
    ? (status as AgendaBoardStatus)
    : "Pending";
}

export function moveAgendaStatus(
  status: string | undefined,
  direction: -1 | 1,
): AgendaBoardStatus {
  const current = agendaBoardStatuses.indexOf(normalizeAgendaStatus(status));
  const target = Math.min(
    agendaBoardStatuses.length - 1,
    Math.max(0, current + direction),
  );
  return agendaBoardStatuses[target];
}

export function filterTasksByBoard<T extends { boardId?: string | null }>(
  tasks: readonly T[],
  selectedBoard: string,
) {
  if (selectedBoard === "all") return [...tasks];
  if (selectedBoard === "unassigned")
    return tasks.filter((task) => !task.boardId);
  return tasks.filter((task) => task.boardId === selectedBoard);
}

export function groupTasksByStatus<T extends { status?: string }>(
  tasks: readonly T[],
) {
  return agendaBoardStatuses.map((status) => ({
    status,
    tasks: tasks.filter((task) => normalizeAgendaStatus(task.status) === status),
  }));
}
