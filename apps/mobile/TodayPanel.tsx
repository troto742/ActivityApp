import { useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { normalizeMealType, mealSlots } from "./mealPlanner";

type TodayTask = {
  id: string;
  title: string;
  dueAt?: string | null;
  status?: string;
  assignedUserId?: string | null;
  repeatEveryDays?: number | null;
};

export type TodayAction = {
  taskId: string;
  changes: { status?: "Completed" | "Postponed"; postponeTo?: string; stopRecurrence?: boolean };
};

export const routineOptions = [
  { days: 0, label: "No repetir" },
  { days: 1, label: "Cada día" },
  { days: 7, label: "Cada semana" },
  { days: 14, label: "Cada dos semanas" },
] as const;

export function usableHomeTimeZone(value?: string) {
  try {
    return new Intl.DateTimeFormat("en", { timeZone: value ?? "UTC" }).resolvedOptions().timeZone;
  } catch {
    return "UTC";
  }
}

export function homeDay(value: Date | string, timeZone: string) {
  const date = typeof value === "string" ? new Date(value) : value;
  const formatter = new Intl.DateTimeFormat("en", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" });
  const parts = formatter.formatToParts(date);
  return ["year", "month", "day"].map((type) => parts.find((part) => part.type === type)?.value).join("-");
}

export function TodayPanel({
  today, tomorrow, timeZone, tasks, events, meals, memberNames, loading, failed, notice,
  activeTaskId, queuedTaskIds, onRetry, onAction, onStopRoutine,
}: {
  today: string;
  tomorrow: string;
  timeZone: string;
  tasks: TodayTask[];
  events: { id: string; title: string; startsAt?: string }[];
  meals: { id: string; title: string; plannedFor: string; mealType: string }[];
  memberNames: ReadonlyMap<string, string>;
  loading: boolean;
  failed: boolean;
  notice?: string;
  activeTaskId?: string;
  queuedTaskIds: readonly string[];
  onRetry: () => void;
  onAction: (action: TodayAction) => void;
  onStopRoutine: (task: TodayTask) => void;
}) {
  const [showRoutines, setShowRoutines] = useState(false);
  const pending = tasks.filter((task) => task.status !== "Completed" && !queuedTaskIds.includes(task.id));
  const due = pending.filter((task) => !task.dueAt || homeDay(task.dueAt, timeZone) <= today);
  const routines = pending.filter((task) => task.repeatEveryDays);
  const dayEvents = events.filter((event) => event.startsAt && homeDay(event.startsAt, timeZone) === today);
  const dayMeals = meals.filter((meal) => meal.plannedFor === today);
  const clock = new Intl.DateTimeFormat("es-ES", { timeZone, hour: "2-digit", minute: "2-digit" });
  const dateLabel = new Intl.DateTimeFormat("es-ES", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });

  return (
    <ScrollView contentContainerStyle={styles.content}>
      <View>
        <Text style={styles.heading} accessibilityRole="header">Hoy</Text>
        <Text style={styles.meta}>{dateLabel.format(new Date(`${today}T12:00:00Z`))}</Text>
      </View>
      {!!notice && <Text style={styles.notice} accessibilityLiveRegion="polite">{notice}</Text>}
      {failed && (
        <View style={styles.card}>
          <Text style={styles.meta}>No se pudo cargar todo el día.</Text>
          <Pressable accessibilityRole="button" style={styles.secondary} onPress={onRetry}>
            <Text style={styles.secondaryText}>Reintentar</Text>
          </Pressable>
        </View>
      )}
      {loading && <ActivityIndicator />}
      <Text style={styles.section} accessibilityRole="header">Pendientes</Text>
      {!loading && !failed && due.length === 0 && <Text style={styles.meta}>No quedan tareas pendientes para hoy.</Text>}
      {due.map((task) => {
        const day = task.dueAt ? homeDay(task.dueAt, timeZone) : null;
        const who = task.assignedUserId ? memberNames.get(task.assignedUserId) : undefined;
        const frequency = routineOptions.find((option) => option.days === task.repeatEveryDays)?.label;
        const details = [
          task.dueAt && day ? (day < today ? "Atrasada" : clock.format(new Date(task.dueAt))) : "Sin fecha",
          who,
          frequency,
        ].filter(Boolean).join(" · ");
        return (
          <View key={task.id} style={styles.card}>
            <Text style={styles.title}>{task.title}</Text>
            <Text style={styles.meta}>{details}</Text>
            <View style={styles.actions}>
              <Pressable accessibilityRole="button" accessibilityLabel={`Completar ${task.title}`}
                disabled={!!activeTaskId} aria-busy={activeTaskId === task.id} style={styles.primary}
                onPress={() => onAction({ taskId: task.id, changes: { status: "Completed" } })}>
                <Text style={styles.primaryText}>Completar</Text>
              </Pressable>
              <Pressable accessibilityRole="button" accessibilityLabel={`Aplazar ${task.title} a mañana`}
                disabled={!!activeTaskId} style={styles.secondary}
                onPress={() => onAction({ taskId: task.id, changes: { status: "Postponed", postponeTo: tomorrow } })}>
                <Text style={styles.secondaryText}>A mañana</Text>
              </Pressable>
            </View>
          </View>
        );
      })}
      {!!dayEvents.length && (
        <View style={styles.card}>
          <Text style={styles.section} accessibilityRole="header">Agenda</Text>
          {dayEvents.map((event) => <Text key={event.id} style={styles.title}>{clock.format(new Date(event.startsAt!))} · {event.title}</Text>)}
        </View>
      )}
      {!!dayMeals.length && (
        <View style={styles.card}>
          <Text style={styles.section} accessibilityRole="header">Menú del día</Text>
          {dayMeals.map((meal) => <Text key={meal.id} style={styles.title}>{mealSlots.find((slot) => slot.type === normalizeMealType(meal.mealType))?.label ?? "Comida"} · {meal.title}</Text>)}
        </View>
      )}
      {!!routines.length && (
        <View style={styles.card}>
          <Pressable accessibilityRole="button" aria-expanded={showRoutines} style={styles.secondary}
            onPress={() => setShowRoutines(!showRoutines)}>
            <Text style={styles.secondaryText}>Rutinas activas ({routines.length})</Text>
          </Pressable>
          {showRoutines && routines.map((task) => (
            <View key={task.id} style={styles.routine}>
              <Text style={styles.title}>{task.title}</Text>
              {!!task.dueAt && <Text style={styles.meta}>Próxima: {dateLabel.format(new Date(`${homeDay(task.dueAt, timeZone)}T12:00:00Z`))}</Text>}
              <Pressable accessibilityRole="button" accessibilityLabel={`Dejar de repetir ${task.title}`}
                disabled={!!activeTaskId} style={styles.secondary} onPress={() => onStopRoutine(task)}>
                <Text style={styles.secondaryText}>Dejar de repetir</Text>
              </Pressable>
            </View>
          ))}
        </View>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { gap: 10, paddingBottom: 16 },
  heading: { color: "#283B32", fontSize: 27, fontWeight: "900" },
  section: { color: "#283B32", fontSize: 17, fontWeight: "800" },
  title: { color: "#283B32", fontSize: 15, fontWeight: "700" },
  meta: { color: "#5B6658", lineHeight: 20 },
  notice: { backgroundColor: "#E6EEE3", color: "#344D3F", borderRadius: 10, padding: 10 },
  card: { gap: 6, padding: 12, borderRadius: 14, backgroundColor: "#FFFDF7", borderWidth: 1, borderColor: "#DED9CA" },
  routine: { gap: 5, paddingTop: 8, borderTopWidth: 1, borderTopColor: "#DED9CA" },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  primary: { minHeight: 44, justifyContent: "center", paddingHorizontal: 12, borderRadius: 10, backgroundColor: "#416450" },
  primaryText: { color: "#FFFFFF", fontWeight: "800" },
  secondary: { minHeight: 44, justifyContent: "center", alignSelf: "flex-start", paddingHorizontal: 12, borderRadius: 10, backgroundColor: "#EEE9DB" },
  secondaryText: { color: "#344D3F", fontWeight: "800" },
});
