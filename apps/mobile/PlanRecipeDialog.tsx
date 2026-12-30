import { useState } from "react";
import { Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { AccessibleButton } from "./AccessibleButton";
import { mealSlots, mealWeekLabel, normalizeMealType, shiftMealDate, type MealSlotType } from "./mealPlanner";

export type RecipePlan = { plannedFor: string; mealType: MealSlotType; servings: number };

const shortDate = new Intl.DateTimeFormat("es-ES", { weekday: "short", day: "numeric", timeZone: "UTC" });
const fullDate = new Intl.DateTimeFormat("es-ES", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });

export function PlanRecipeDialog({ name, today, initialType, initialServings, meals, busy, error, onClose, onSave }: {
  name: string;
  today: string;
  initialType: MealSlotType;
  initialServings: number;
  meals: { title: string; plannedFor: string; mealType: string }[];
  busy: boolean;
  error?: string;
  onClose: () => void;
  onSave: (plan: RecipePlan) => void;
}) {
  const [period, setPeriod] = useState(today);
  const [day, setDay] = useState(today);
  const [type, setType] = useState(initialType);
  const [servings, setServings] = useState(String(initialServings));
  const amount = Number(servings);
  const valid = Number.isInteger(amount) && amount >= 1 && amount <= 100;
  const days = Array.from({ length: 7 }, (_, index) => shiftMealDate(period, index));
  const planned = meals.filter((meal) => meal.plannedFor === day && normalizeMealType(meal.mealType) === type);
  const movePeriod = (direction: -1 | 1) => {
    setPeriod(shiftMealDate(period, direction * 7));
    setDay(shiftMealDate(day, direction * 7));
  };
  const chooseToday = () => {
    setPeriod(today);
    setDay(today);
  };

  return (
    <Modal visible transparent animationType="fade" onRequestClose={() => { if (!busy) onClose(); }}>
      <View style={styles.backdrop}>
        <View style={styles.card}>
          <Text style={styles.title} accessibilityRole="header">Planificar receta</Text>
          <Text style={styles.recipe}>{name}</Text>
          <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
            <View style={styles.period}>
              <AccessibleButton label="Días anteriores" disabled={busy} style={styles.step}
                onPress={() => movePeriod(-1)}><Text style={styles.arrow}>‹</Text></AccessibleButton>
              <Text style={styles.periodLabel} accessibilityLiveRegion="polite">{mealWeekLabel(period)}</Text>
              <AccessibleButton label="Días siguientes" disabled={busy} style={styles.step}
                onPress={() => movePeriod(1)}><Text style={styles.arrow}>›</Text></AccessibleButton>
            </View>
            <View style={styles.choices} accessibilityRole="radiogroup" accessibilityLabel="Día de la receta">
              {days.map((date) => {
                const value = new Date(`${date}T12:00:00Z`);
                const shortcut = date === today ? "Hoy" : date === shiftMealDate(today, 1) ? "Mañana" : "";
                const selected = date === day;
                return (
                  <Pressable key={date} accessibilityRole="radio" accessibilityLabel={`${shortcut ? shortcut + ", " : ""}${fullDate.format(value)}`}
                    aria-checked={selected} accessibilityState={{ checked: selected, disabled: busy }} disabled={busy}
                    style={[styles.chip, selected && styles.selected]} onPress={() => setDay(date)}>
                    <Text style={styles.chipText}>{shortcut || shortDate.format(value)}</Text>
                  </Pressable>
                );
              })}
            </View>
            {period !== today && <AccessibleButton label="Volver a hoy" disabled={busy}
              style={styles.today} textStyle={styles.chipText} onPress={chooseToday} />}
            <Text style={styles.label}>Comida</Text>
            <View style={styles.choices} accessibilityRole="radiogroup" accessibilityLabel="Tipo de comida">
              {mealSlots.map((slot) => (
                <Pressable key={slot.type} accessibilityRole="radio" accessibilityLabel={slot.label}
                  aria-checked={type === slot.type} accessibilityState={{ checked: type === slot.type, disabled: busy }} disabled={busy}
                  style={[styles.chip, type === slot.type && styles.selected]} onPress={() => setType(slot.type)}>
                  <Text style={styles.chipText}>{slot.label}</Text>
                </Pressable>
              ))}
            </View>
            {!!planned.length && <Text style={styles.meta}>Ya en el menú: {planned.map((meal) => meal.title).join(" · ")}</Text>}
            <Text style={styles.label}>Raciones</Text>
            <View style={styles.stepper}>
              <AccessibleButton label="Quitar una ración" disabled={busy || !valid || amount <= 1} style={styles.step}
                onPress={() => setServings(String(amount - 1))}><Text style={styles.arrow}>−</Text></AccessibleButton>
              <TextInput value={servings} onChangeText={setServings} keyboardType="number-pad" maxLength={3}
                accessibilityLabel="Raciones para la receta" style={styles.input} editable={!busy} />
              <AccessibleButton label="Añadir una ración" disabled={busy || !valid || amount >= 100} style={styles.step}
                onPress={() => setServings(String(amount + 1))}><Text style={styles.arrow}>+</Text></AccessibleButton>
            </View>
            {!valid && <Text style={styles.error}>Indica de 1 a 100 raciones.</Text>}
            {!!error && <Text style={styles.error} accessibilityLiveRegion="polite">{error}</Text>}
          </ScrollView>
          <View style={styles.actions}>
            <AccessibleButton label="Cancelar" disabled={busy} style={styles.secondary} textStyle={styles.chipText} onPress={onClose} />
            <AccessibleButton label="Añadir al menú" busy={busy} disabled={!valid} style={styles.primary} textStyle={styles.primaryText}
              onPress={() => onSave({ plannedFor: day, mealType: type, servings: amount })} />
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, padding: 14, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(40,53,45,.38)" },
  card: { width: "100%", maxWidth: 480, maxHeight: "92%", padding: 14, gap: 8, borderRadius: 18, backgroundColor: "#FAF6ED" },
  title: { color: "#283B32", fontSize: 22, fontWeight: "900" },
  recipe: { color: "#283B32", fontSize: 16, fontWeight: "800" },
  content: { gap: 7 },
  period: { flexDirection: "row", alignItems: "center", gap: 8 },
  periodLabel: { flex: 1, textAlign: "center", color: "#283B32", fontWeight: "800" },
  choices: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  chip: { minHeight: 44, paddingHorizontal: 9, justifyContent: "center", borderWidth: 1, borderColor: "#DED9CA", backgroundColor: "#FFFDF7", borderRadius: 10 },
  selected: { backgroundColor: "#E6EEE3", borderColor: "#70927C" },
  chipText: { color: "#344D3F", fontWeight: "800", textAlign: "center" },
  label: { color: "#283B32", fontWeight: "800" },
  meta: { color: "#5B6658", lineHeight: 19 },
  stepper: { flexDirection: "row", alignItems: "center", gap: 8 },
  step: { minWidth: 44, paddingHorizontal: 8, backgroundColor: "#E6EEE3", borderRadius: 10 },
  today: { alignSelf: "flex-start", paddingHorizontal: 10, borderRadius: 10, backgroundColor: "#E6EEE3" },
  arrow: { color: "#416450", fontWeight: "800", fontSize: 23, textAlign: "center" },
  input: { height: 44, width: 65, textAlign: "center", borderWidth: 1, borderColor: "#DED9CA", borderRadius: 10, color: "#283B32", backgroundColor: "#FFFDF7" },
  actions: { flexDirection: "row", flexWrap: "wrap", justifyContent: "flex-end", gap: 8 },
  primary: { paddingHorizontal: 12, borderRadius: 10, backgroundColor: "#416450" },
  primaryText: { color: "#FFF", fontWeight: "800", textAlign: "center" },
  secondary: { paddingHorizontal: 10, borderRadius: 10, backgroundColor: "#EEE9DB" },
  error: { color: "#8C3B29" },
});
