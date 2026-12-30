import { useState } from "react";
import { ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { AccessibleButton } from "./AccessibleButton";
import { normalizeMealType, mealSlots } from "./mealPlanner";
import { CookingReview, type CookingPreview, type Consumption, type CookingResult } from "./CookingReview";
import { RoutineRotationFields } from "./RoutineRotationFields";

type TodayMeal = { id: string; title: string; plannedFor: string; mealType: string; cookedAt?: string | null };

type TodayTask = {
  id: string;
  title: string;
  dueAt?: string | null;
  status?: string;
  assignedUserId?: string | null;
  repeatEveryDays?: number | null;
  rotationUserIds?: string[];
};

export type TodayAction = {
  taskId: string;
  changes: { status?: "Completed" | "Postponed"; postponeTo?: string; stopRecurrence?: boolean; rotationUserIds?: string[] };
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
  activeTaskId, queuedTaskIds, onRetry, onAction, onStopRoutine, onSaveRotation, homeId, onLoadCooking, onConfirmCooking, onCooked,
}: {
  homeId: string;
  today: string;
  tomorrow: string;
  timeZone: string;
  tasks: TodayTask[];
  events: { id: string; title: string; startsAt?: string }[];
  meals: TodayMeal[];
  memberNames: ReadonlyMap<string, string>;
  loading: boolean;
  failed: boolean;
  notice?: string;
  activeTaskId?: string;
  queuedTaskIds: readonly string[];
  onRetry: () => void;
  onAction: (action: TodayAction) => void;
  onStopRoutine: (task: TodayTask) => void;
  onSaveRotation: (taskId: string, order: string[]) => Promise<void>;
  onLoadCooking: (mealId: string) => Promise<CookingPreview>;
  onConfirmCooking: (mealId: string, items: Consumption) => Promise<CookingResult>;
  onCooked: (mealId: string, result: CookingResult, hasConsumption: boolean) => void;
}) {
  const [showRoutines, setShowRoutines] = useState(false);
  const [cooking, setCooking] = useState<TodayMeal>();
  const [rotation, setRotation] = useState<{ task: TodayTask; order?: string[] }>();
  const [rotationError, setRotationError] = useState("");
  const pending = tasks.filter((task) => task.status !== "Completed" && !queuedTaskIds.includes(task.id));
  const due = pending.filter((task) => !task.dueAt || homeDay(task.dueAt, timeZone) <= today);
  const routines = pending.filter((task) => task.repeatEveryDays);
  const dayEvents = events.filter((event) => event.startsAt && homeDay(event.startsAt, timeZone) === today);
  const dayMeals = meals.filter((meal) => meal.plannedFor === today);
  const clock = new Intl.DateTimeFormat("es-ES", { timeZone, hour: "2-digit", minute: "2-digit" });
  const dateLabel = new Intl.DateTimeFormat("es-ES", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
  const rotationMembers = [...memberNames].map(([userId, name]) => ({ userId, name }));
  const editingRotation = rotation !== undefined && rotation.task.id === activeTaskId;
  const closeRotation = () => { if (!editingRotation) setRotation(undefined); };
  const editRotation = (task: TodayTask) => {
    const ids = (task.rotationUserIds ?? []).filter((id) => memberNames.has(id));
    const current = task.assignedUserId ? ids.indexOf(task.assignedUserId) : -1;
    setRotationError("");
    setRotation({ task, order: ids.length < 2 ? undefined : current > 0 ? [...ids.slice(current), ...ids.slice(0, current)] : ids });
  };
  const saveRotation = (taskId: string, order: string[]) => {
    setRotationError("");
    void onSaveRotation(taskId, order).then(() => setRotation(undefined))
      .catch((error: Error) => setRotationError(error.message));
  };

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
          who && task.rotationUserIds?.length ? `Turno de ${who}` : who,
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
          {dayMeals.map((meal) => (
            <View key={meal.id} style={styles.mealRow}>
              <View style={styles.mealName}>
                <Text style={styles.meta}>{mealSlots.find((slot) => slot.type === normalizeMealType(meal.mealType))?.label ?? "Comida"}</Text>
                <Text style={styles.title}>{meal.title}</Text>
              </View>
              {meal.cookedAt
                ? <Text style={styles.cooked}>Cocinado</Text>
                : <Pressable accessibilityRole="button" accessibilityLabel={`Marcar como cocinado: ${meal.title}`}
                    style={styles.secondary} onPress={() => setCooking(meal)}>
                    <Text style={styles.secondaryText}>Hecho</Text>
                  </Pressable>}
            </View>
          ))}
        </View>
      )}
      {!!routines.length && (
        <View style={styles.card}>
          <Pressable accessibilityRole="button" aria-expanded={showRoutines} style={styles.secondary}
            onPress={() => setShowRoutines(!showRoutines)}>
            <Text style={styles.secondaryText}>Rutinas activas ({routines.length})</Text>
          </Pressable>
          {showRoutines && routines.map((task) => {
            const who = task.assignedUserId ? memberNames.get(task.assignedUserId) : undefined;
            const order = (task.rotationUserIds ?? []).filter((id) => memberNames.has(id));
            const current = task.assignedUserId ? order.indexOf(task.assignedUserId) : -1;
            const next = order.length > 1 ? memberNames.get(order[(current + 1) % order.length]) : undefined;
            return (
              <View key={task.id} style={styles.routine}>
                <Text style={styles.title}>{task.title}</Text>
                {!!task.dueAt && <Text style={styles.meta}>Próxima: {dateLabel.format(new Date(`${homeDay(task.dueAt, timeZone)}T12:00:00Z`))}</Text>}
                {!!who && <Text style={styles.meta}>{order.length ? `Turno de ${who}` : `Responsable: ${who}`}</Text>}
                {!!next && <Text style={styles.meta}>Después: {next}</Text>}
                <View style={styles.actions}>
                  <Pressable accessibilityRole="button" accessibilityLabel={`Configurar turnos de ${task.title}`}
                    disabled={!!activeTaskId} style={styles.secondary} onPress={() => editRotation(task)}>
                    <Text style={styles.secondaryText}>Turnos</Text>
                  </Pressable>
                  <Pressable accessibilityRole="button" accessibilityLabel={`Dejar de repetir ${task.title}`}
                    disabled={!!activeTaskId} style={styles.secondary} onPress={() => onStopRoutine(task)}>
                    <Text style={styles.secondaryText}>Dejar de repetir</Text>
                  </Pressable>
                </View>
              </View>
            );
          })}
        </View>
      )}
      {cooking && <CookingReview
        key={cooking.id} title={cooking.title} homeId={homeId} mealId={cooking.id}
        onLoad={() => onLoadCooking(cooking.id)} onConfirm={(items) => onConfirmCooking(cooking.id, items)}
        onClose={() => setCooking(undefined)}
        onDone={(result, hasConsumption) => {
          onCooked(cooking.id, result, hasConsumption);
          setCooking(undefined);
        }} />}
      {rotation && <Modal visible transparent animationType="fade" onRequestClose={closeRotation}>
        <View style={styles.backdrop}>
          <View style={styles.dialog}>
            <Text style={styles.section} accessibilityRole="header">Turnos de la rutina</Text>
            <Text style={styles.title}>{rotation.task.title}</Text>
            <ScrollView keyboardShouldPersistTaps="handled">
              <RoutineRotationFields members={rotationMembers} order={rotation.order} disabled={editingRotation}
                onChange={(order) => setRotation({ ...rotation, order })} />
            </ScrollView>
            {!!rotationError && <Text style={styles.error} accessibilityLiveRegion="polite">{rotationError}</Text>}
            <View style={styles.actions}>
              <AccessibleButton label="Cancelar" disabled={editingRotation} style={styles.secondary} textStyle={styles.secondaryText} onPress={closeRotation} />
              <AccessibleButton label="Guardar turnos" busy={editingRotation}
                disabled={rotation.order !== undefined && rotation.order.filter((id) => memberNames.has(id)).length < 2}
                style={styles.primary} textStyle={styles.primaryText}
                onPress={() => saveRotation(rotation.task.id, rotation.order?.filter((id) => memberNames.has(id)) ?? [])} />
            </View>
          </View>
        </View>
      </Modal>}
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
  backdrop: { flex: 1, padding: 14, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(40,53,45,.38)" },
  dialog: { width: "100%", maxWidth: 480, maxHeight: "92%", padding: 14, gap: 8, borderRadius: 18, backgroundColor: "#FAF6ED" },
  error: { color: "#8C3B29" },
  card: { gap: 6, padding: 12, borderRadius: 14, backgroundColor: "#FFFDF7", borderWidth: 1, borderColor: "#DED9CA" },
  routine: { gap: 5, paddingTop: 8, borderTopWidth: 1, borderTopColor: "#DED9CA" },
  mealRow: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 8, paddingTop: 6 },
  mealName: { flexGrow: 1, flexShrink: 1, minWidth: 130 },
  cooked: { color: "#416450", fontWeight: "800" },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  primary: { minHeight: 44, justifyContent: "center", paddingHorizontal: 12, borderRadius: 10, backgroundColor: "#416450" },
  primaryText: { color: "#FFFFFF", fontWeight: "800" },
  secondary: { minHeight: 44, justifyContent: "center", alignSelf: "flex-start", paddingHorizontal: 12, borderRadius: 10, backgroundColor: "#EEE9DB" },
  secondaryText: { color: "#344D3F", fontWeight: "800" },
});
