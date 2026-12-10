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
