import { useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, TextInput } from "react-native";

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
];

export function TaskCreationFields({
  title,
  time,
  taskSuggestion,
  onTitle,
  onTime,
  onTaskSuggestion,
}: {
  title: string;
  time: string;
  taskSuggestion: string;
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
          {[...commonTaskSuggestions, customTaskSuggestion].map((suggestion) => {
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
    color: "#766779",
    marginTop: 6,
  },
  input: {
    minHeight: 48,
    backgroundColor: "#FFFDFE",
    borderWidth: 1,
    borderColor: "#EADFEB",
    borderRadius: 14,
    padding: 14,
    fontSize: 16,
  },
  inputInvalid: { borderColor: "#C9879B" },
  hint: { color: "#928395", fontSize: 12, marginTop: -4 },
  selectButton: {
    minHeight: 48,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    backgroundColor: "#FFFDFE",
    borderWidth: 1,
    borderColor: "#EADFEB",
    borderRadius: 14,
    paddingHorizontal: 14,
  },
  selectButtonText: { flex: 1, color: "#49384F", fontSize: 16 },
  placeholder: { color: "#9B8D9E" },
  chevron: { color: "#8665A7", fontSize: 20, marginLeft: 12 },
  options: {
    maxHeight: 228,
    backgroundColor: "#FFFDFE",
    borderWidth: 1,
    borderColor: "#E5D5E8",
    borderRadius: 14,
    padding: 6,
  },
  option: {
    minHeight: 44,
    justifyContent: "center",
    borderRadius: 10,
    paddingHorizontal: 12,
  },
  optionActive: { backgroundColor: "#EADCF3" },
  optionText: { color: "#5E4A65", fontWeight: "600" },
});
