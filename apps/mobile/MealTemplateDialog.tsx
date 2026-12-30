import { useState } from "react";
import { ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AccessibleButton } from "./AccessibleButton";
import { mealSlots, mealWeekLabel, normalizeMealType, shiftMealDate } from "./mealPlanner";

type TemplateEntry = { id: string; title: string; mealType: string; dayOffset: number; servings?: number | null };
export type SavedMealTemplate = { id: string; name: string; entries: TemplateEntry[] };
export type AppliedMealTemplate = { added: number; alreadyApplied: number };
type Step = { kind: "library" } | { kind: "save"; key: string } |
  { kind: "apply"; template: SavedMealTemplate; target: string; selected: string[] };

const days = ["Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado", "Domingo"];
const shortDays = ["Lun", "Mar", "Mié", "Jue", "Vie", "Sáb", "Dom"];

function SelectionChip({ label, shortLabel, ids, chosen, disabled, onToggle }: {
  label: string;
  shortLabel?: string;
  ids: string[];
  chosen: string[];
  disabled: boolean;
  onToggle: (ids: string[]) => void;
}) {
  const count = ids.filter((id) => chosen.includes(id)).length;
  const checked = count === ids.length ? true : count > 0 ? "mixed" : false;
  return (
    <Pressable accessibilityRole="checkbox" accessibilityLabel={label} aria-checked={checked} accessibilityState={{ checked, disabled }}
      disabled={disabled} onPress={() => onToggle(ids)} style={[styles.chip, count > 0 && styles.chipSelected]}>
      <Text style={styles.secondaryText}>{count === ids.length ? "✓ " : count > 0 ? "− " : ""}{shortLabel ?? label}</Text>
    </Pressable>
  );
}

export function MealTemplateDialog({ homeId, weekStart, dishCount, newKey, load, save, apply, onApplied, onClose }: {
  homeId: string;
  weekStart: string;
  dishCount: number;
  newKey: () => string;
  load: () => Promise<SavedMealTemplate[]>;
  save: (name: string, key: string) => Promise<{ id: string; name: string }>;
  apply: (templateId: string, target: string, ids: string[]) => Promise<AppliedMealTemplate>;
  onApplied: (target: string, result: AppliedMealTemplate) => void;
  onClose: () => void;
}) {
  const [step, setStep] = useState<Step>({ kind: "library" });
  const [name, setName] = useState("");
  const [notice, setNotice] = useState("");
  const qc = useQueryClient();
  const queryKey = ["meal-templates", homeId];
  const templates = useQuery({ queryKey, queryFn: load });
  const saveTemplate = useMutation({
    mutationFn: ({ name, key }: { name: string; key: string }) => save(name, key),
    onSuccess: (template) => {
      void qc.invalidateQueries({ queryKey });
      setNotice(`Se guardó «${template.name}».`);
      setStep({ kind: "library" });
    },
  });
  const applyTemplate = useMutation({
    mutationFn: ({ template, target, selected }: Extract<Step, { kind: "apply" }>) =>
      apply(template.id, target, selected),
    onSuccess: (result, { target }) => onApplied(target, result),
  });
  const busy = saveTemplate.isPending || applyTemplate.isPending;
  const back = () => {
    if (busy) return;
    if (step.kind === "library") onClose();
    else setStep({ kind: "library" });
  };
  const toggle = (ids: string[]) => setStep((current) => {
    if (current.kind !== "apply") return current;
    const selected = ids.every((id) => current.selected.includes(id))
      ? current.selected.filter((id) => !ids.includes(id))
      : [...new Set([...current.selected, ...ids])];
    return { ...current, selected };
  });

  return (
    <Modal visible transparent animationType="fade" onRequestClose={back}>
      <View style={styles.backdrop}>
        <View style={styles.card}>
          <Text style={styles.title} accessibilityRole="header">
            {step.kind === "library" ? "Plantillas semanales" : step.kind === "save" ? "Guardar semana como plantilla" : step.template.name}
          </Text>
          {step.kind === "library" && (
            <>
              {!!notice && <Text style={styles.status} accessibilityLiveRegion="polite">{notice}</Text>}
              <AccessibleButton label="Guardar esta semana" disabled={!dishCount} style={styles.primary} textStyle={styles.primaryText}
                onPress={() => {
                  setName("");
                  setNotice("");
                  saveTemplate.reset();
                  setStep({ kind: "save", key: newKey() });
                }} />
              {templates.isPending && <ActivityIndicator />}
              {templates.error && (
                <>
                  <Text style={styles.error} accessibilityLiveRegion="polite">{templates.error.message}</Text>
                  <AccessibleButton label="Volver a cargar plantillas" busy={templates.isFetching} style={styles.secondary}
                    textStyle={styles.secondaryText} onPress={() => void templates.refetch()} />
                </>
              )}
              {templates.isSuccess && !templates.data.length && <Text style={styles.meta}>Todavía no hay plantillas guardadas.</Text>}
              <ScrollView contentContainerStyle={styles.rows} keyboardShouldPersistTaps="handled">
                {(templates.data ?? []).map((template) => (
                  <Pressable key={template.id} accessibilityRole="button" accessibilityLabel={`Usar plantilla ${template.name}`}
                    style={styles.templateRow} onPress={() => {
                      applyTemplate.reset();
                      setStep({ kind: "apply", template, target: weekStart, selected: [] });
                    }}>
                    <View style={styles.rowLabel}>
                      <Text style={styles.name}>{template.name}</Text>
                      <Text style={styles.meta}>{template.entries.length} {template.entries.length === 1 ? "plato" : "platos"}</Text>
                    </View>
                    <Text style={styles.chevron}>›</Text>
                  </Pressable>
                ))}
              </ScrollView>
              <AccessibleButton label="Cerrar" style={styles.secondary} textStyle={styles.secondaryText} onPress={back} />
            </>
          )}
          {step.kind === "save" && (
            <>
              <Text style={styles.meta}>{mealWeekLabel(weekStart)} · {dishCount} {dishCount === 1 ? "plato" : "platos"}</Text>
              <TextInput value={name} onChangeText={setName} placeholder="Ej. Semana de cenas rápidas"
                accessibilityLabel="Nombre de la plantilla" maxLength={120} style={styles.input} editable={!busy} />
              {saveTemplate.error && <Text style={styles.error} accessibilityLiveRegion="polite">{saveTemplate.error.message}</Text>}
              <View style={styles.actions}>
                <AccessibleButton label="Volver" disabled={busy} style={styles.secondary} textStyle={styles.secondaryText} onPress={back} />
                <AccessibleButton label="Guardar plantilla" busy={busy} disabled={!name.trim()} style={styles.primary} textStyle={styles.primaryText}
                  onPress={() => saveTemplate.mutate({ name: name.trim(), key: step.key })} />
              </View>
            </>
          )}
          {step.kind === "apply" && (
            <>
              <View style={styles.period}>
                <AccessibleButton label="Semana de destino anterior" disabled={busy} style={styles.secondary}
                  onPress={() => setStep({ ...step, target: shiftMealDate(step.target, -7) })}><Text style={styles.chevron}>‹</Text></AccessibleButton>
                <View style={styles.rowLabel}>
                  <Text style={styles.meta}>Semana de destino</Text>
                  <Text style={styles.name} accessibilityLiveRegion="polite">{mealWeekLabel(step.target)} {step.target.slice(0, 4)}</Text>
                </View>
                <AccessibleButton label="Semana de destino siguiente" disabled={busy} style={styles.secondary}
                  onPress={() => setStep({ ...step, target: shiftMealDate(step.target, 7) })}><Text style={styles.chevron}>›</Text></AccessibleButton>
              </View>
              <ScrollView contentContainerStyle={styles.rows} keyboardShouldPersistTaps="handled">
                <View style={styles.chips}>
                  <AccessibleButton label="Seleccionar todo" disabled={busy || step.selected.length === step.template.entries.length}
                    style={styles.secondary} textStyle={styles.secondaryText}
                    onPress={() => setStep({ ...step, selected: step.template.entries.map((entry) => entry.id) })} />
                  <AccessibleButton label="Quitar selección" disabled={busy || step.selected.length === 0}
                    style={styles.secondary} textStyle={styles.secondaryText} onPress={() => setStep({ ...step, selected: [] })} />
                </View>
                <Text style={styles.name}>Por día</Text>
                <View style={styles.chips}>
                  {days.map((day, offset) => {
                    const ids = step.template.entries.filter((entry) => entry.dayOffset === offset).map((entry) => entry.id);
                    return ids.length > 0 && <SelectionChip key={day} label={day} shortLabel={shortDays[offset]}
                      ids={ids} chosen={step.selected} onToggle={toggle} disabled={busy} />;
                  })}
                </View>
                <Text style={styles.name}>Por tipo de comida</Text>
                <View style={styles.chips}>
                  {mealSlots.map(({ type, label }) => {
                    const ids = step.template.entries.filter((entry) => normalizeMealType(entry.mealType) === type).map((entry) => entry.id);
                    return ids.length > 0 && <SelectionChip key={type} label={`${label}s`}
                      ids={ids} chosen={step.selected} onToggle={toggle} disabled={busy} />;
                  })}
                </View>
                {days.map((day, offset) => {
                  const entries = step.template.entries.filter((entry) => entry.dayOffset === offset);
                  return entries.length > 0 && <View key={day} style={styles.day}>
                    <Text style={styles.name} accessibilityRole="header">{day}</Text>
                    {entries.map((entry) => {
                      const included = step.selected.includes(entry.id);
                      const type = mealSlots.find((slot) => slot.type === normalizeMealType(entry.mealType))?.label ?? "Comida";
                      return <Pressable key={entry.id} accessibilityRole="checkbox" accessibilityLabel={`Incluir ${entry.title}, ${day}, ${type}`}
                        aria-checked={included} accessibilityState={{ checked: included, disabled: busy }} disabled={busy}
                        style={styles.dish} onPress={() => toggle([entry.id])}>
                        <Text style={styles.check}>{included ? "✓" : "○"}</Text>
                        <View style={styles.rowLabel}>
                          <Text style={styles.name}>{entry.title}</Text>
                          <Text style={styles.meta}>{type}{entry.servings ? ` · ${entry.servings} ${entry.servings === 1 ? "ración" : "raciones"}` : ""}</Text>
                        </View>
                      </Pressable>;
                    })}
                  </View>;
                })}
              </ScrollView>
              <Text style={styles.meta}>{step.selected.length} seleccionados. Se añaden a los platos que ya tengas.</Text>
              {applyTemplate.error && <Text style={styles.error} accessibilityLiveRegion="polite">{applyTemplate.error.message}</Text>}
              <View style={styles.actions}>
                <AccessibleButton label="Volver" disabled={busy} style={styles.secondary} textStyle={styles.secondaryText} onPress={back} />
                <AccessibleButton label="Añadir selección" busy={busy} disabled={!step.selected.length} style={styles.primary}
                  textStyle={styles.primaryText} onPress={() => applyTemplate.mutate(step)} />
              </View>
            </>
          )}
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, padding: 14, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(40,53,45,.38)" },
  card: { width: "100%", maxWidth: 520, maxHeight: "92%", padding: 14, gap: 8, borderRadius: 18, backgroundColor: "#FAF6ED" },
  title: { color: "#283B32", fontSize: 22, fontWeight: "900" },
  name: { color: "#283B32", fontWeight: "800" },
  meta: { color: "#5B6658", lineHeight: 19 },
  error: { color: "#8C3B29" },
  status: { color: "#344D3F", fontWeight: "800" },
  period: { flexDirection: "row", alignItems: "center", gap: 10 },
  rowLabel: { flex: 1 },
  chevron: { minWidth: 20, textAlign: "center", color: "#416450", fontSize: 23, fontWeight: "800" },
  rows: { gap: 8 },
  templateRow: { minHeight: 52, padding: 8, flexDirection: "row", alignItems: "center", gap: 6, borderRadius: 10, backgroundColor: "#FFFDF7" },
  input: { minHeight: 44, paddingHorizontal: 10, borderWidth: 1, borderColor: "#DED9CA", borderRadius: 10, color: "#283B32", backgroundColor: "#FFFDF7" },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  chip: { minHeight: 44, justifyContent: "center", paddingHorizontal: 9, borderRadius: 10, backgroundColor: "#FFFDF7", borderWidth: 1, borderColor: "#DED9CA" },
  chipSelected: { backgroundColor: "#E6EEE3", borderColor: "#93A891" },
  day: { gap: 4, paddingTop: 6 },
  dish: { minHeight: 44, flexDirection: "row", alignItems: "center", gap: 8, padding: 6, borderRadius: 8, backgroundColor: "#FFFDF7" },
  check: { width: 23, textAlign: "center", color: "#416450", fontWeight: "900", fontSize: 18 },
  actions: { flexDirection: "row", flexWrap: "wrap", justifyContent: "flex-end", gap: 8 },
  primary: { borderRadius: 10, paddingHorizontal: 12, backgroundColor: "#416450" },
  primaryText: { color: "#FFF", fontWeight: "800", textAlign: "center" },
  secondary: { borderRadius: 10, paddingHorizontal: 10, backgroundColor: "#E6EEE3" },
  secondaryText: { color: "#344D3F", fontWeight: "800", textAlign: "center" },
});
