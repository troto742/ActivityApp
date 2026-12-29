import { useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, TextInput } from "react-native";
import { commonTimes } from "./formPresets";
import { distinctChoices, QuickChoices } from "./QuickChoices";

export const customTaskSuggestion = "__other__";

export const commonTaskSuggestions = [
  "Limpiar la cocina",
  "Limpiar el baño",
  "Poner la lavadora",
  "Tender o recoger la ropa",
  "Sacar la basura",
  "Hacer la compra",
  "Cambiar las sábanas",
  "Ordenar la casa",
  "Regar las plantas",
  "Pasar la aspiradora",
  "Fregar el suelo",
  "Preparar la comida",
  "Revisar la despensa",
  "Limpiar la nevera",
  "Pasear al perro",
  "Cambiar la arena del gato",
  "Pagar las facturas",
];

export function TaskCreationFields({
  title,
  time,
  taskSuggestion,
  recentTitles = [],
  onTitle,
  onTime,
  onTaskSuggestion,
}: {
  title: string;
  time: string;
  taskSuggestion: string;
  recentTitles?: string[];
  onTitle: (value: string) => void;
  onTime: (value: string) => void;
  onTaskSuggestion: (value: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const validTime = /^([01]\d|2[0-3]):[0-5]\d$/.test(time);

  return (
    <>
      <Text style={styles.label}>Tarea habitual</Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Seleccionar una tarea habitual"
        accessibilityState={{ expanded: open }}
        style={styles.selectButton}
        onPress={() => setOpen((current) => !current)}
      >
        <Text
          style={[styles.selectButtonText, !taskSuggestion && styles.placeholder]}
        >
          {taskSuggestion === customTaskSuggestion
            ? "Otra tarea"
            : taskSuggestion || "Elige una opción"}
        </Text>
        <Text style={styles.chevron}>{open ? "⌃" : "⌄"}</Text>
      </Pressable>

      {open && (
        <ScrollView
          style={styles.options}
          nestedScrollEnabled
          showsVerticalScrollIndicator
        >
          {[...distinctChoices([...recentTitles.slice(0, 12), ...commonTaskSuggestions]), customTaskSuggestion].map((suggestion) => {
            const label =
              suggestion === customTaskSuggestion ? "Otra tarea…" : suggestion;
            return (
              <Pressable
                key={suggestion}
                accessibilityRole="button"
                accessibilityLabel={label}
                style={[
                  styles.option,
                  taskSuggestion === suggestion && styles.optionActive,
                ]}
                onPress={() => {
                  onTaskSuggestion(suggestion);
                  onTitle(suggestion === customTaskSuggestion ? "" : suggestion);
                  setOpen(false);
                }}
              >
                <Text style={styles.optionText}>{label}</Text>
              </Pressable>
            );
          })}
        </ScrollView>
      )}

      {taskSuggestion === customTaskSuggestion && (
        <>
          <Text style={styles.label}>Nombre de la tarea</Text>
          <TextInput
            autoFocus
            accessibilityLabel="Nombre de otra tarea"
            style={styles.input}
            placeholder="Ej. Limpiar el trastero"
            value={title}
            onChangeText={onTitle}
          />
        </>
      )}

      <Text style={styles.label}>Hora</Text>
      <QuickChoices label="Elegir hora de la tarea" options={commonTimes} value={time} onChoose={onTime} />
      <TextInput
        accessibilityLabel="Hora de la tarea"
        style={[styles.input, !validTime && styles.inputInvalid]}
        placeholder="HH:MM"
        value={time}
        maxLength={5}
        keyboardType="numeric"
        onChangeText={onTime}
      />
      <Text style={styles.hint}>Formato de 24 horas, por ejemplo 18:30.</Text>
    </>
  );
}

const styles = StyleSheet.create({
  label: {
    fontSize: 13,
    fontWeight: "700",
    color: "#586455",
    marginTop: 6,
  },
  input: {
    minHeight: 48,
    backgroundColor: "#FFFDF7",
    borderWidth: 1,
    borderColor: "#DDD8C9",
    borderRadius: 14,
    padding: 14,
    fontSize: 16,
  },
  inputInvalid: { borderColor: "#9B5E46" },
  hint: { color: "#5A6C60", fontSize: 12, marginTop: -4 },
  selectButton: {
    minHeight: 48,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    backgroundColor: "#FFFDF7",
    borderWidth: 1,
    borderColor: "#DDD8C9",
    borderRadius: 14,
    paddingHorizontal: 14,
  },
  selectButtonText: { flex: 1, color: "#283B32", fontSize: 16 },
  placeholder: { color: "#5A6C60" },
  chevron: { color: "#416450", fontSize: 20, marginLeft: 12 },
  options: {
    maxHeight: 228,
    backgroundColor: "#FFFDF7",
    borderWidth: 1,
    borderColor: "#E6E2D7",
    borderRadius: 14,
    padding: 6,
  },
  option: {
    minHeight: 44,
    justifyContent: "center",
    borderRadius: 10,
    paddingHorizontal: 12,
  },
  optionActive: { backgroundColor: "#DEEBDF" },
  optionText: { color: "#4A6552", fontWeight: "600" },
});
