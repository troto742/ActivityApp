import { useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { normalizeShoppingName } from "./shoppingPresets";

export function distinctChoices(values: readonly string[]) {
  const seen = new Set<string>();
  return values.map((value) => value.trim()).filter((value) => {
    const key = normalizeShoppingName(value);
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function QuickChoices({
  label,
  options,
  value,
  onChoose,
}: {
  label: string;
  options: readonly string[];
  value?: string;
  onChoose: (choice: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const choices = distinctChoices(options);
  const searchKey = normalizeShoppingName(search);
  const filtered = choices.filter((choice) => normalizeShoppingName(choice).includes(searchKey));
  if (!choices.length) return null;

  return (
    <View>
      <Pressable
        accessibilityRole="button"
        aria-expanded={open}
        style={styles.trigger}
        onPress={() => {
          setOpen(!open);
          setSearch("");
        }}
      >
        <Text style={styles.triggerText}>{label}</Text>
        <Text accessible={false} aria-hidden>{open ? "⌃" : "⌄"}</Text>
      </Pressable>
      {open && (
        <View style={styles.panel}>
          {choices.length > 10 && (
            <TextInput
              accessibilityLabel={`Buscar en ${label.toLowerCase()}`}
              placeholder="Buscar…"
              style={styles.search}
              value={search}
              onChangeText={setSearch}
            />
          )}
          <ScrollView style={styles.list} nestedScrollEnabled keyboardShouldPersistTaps="handled">
            {filtered.map((choice) => (
              <Pressable
                key={choice}
                accessibilityRole="button"
                aria-selected={value === choice}
                style={[styles.option, value === choice && styles.selected]}
                onPress={() => {
                  onChoose(choice);
                  setOpen(false);
                  setSearch("");
                }}
              >
                <Text style={styles.optionText}>{choice}</Text>
              </Pressable>
            ))}
            {!filtered.length && <Text style={styles.empty}>Sin coincidencias</Text>}
          </ScrollView>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  trigger: {
    minHeight: 44,
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    gap: 8,
    backgroundColor: "#E6EEE3",
    borderRadius: 12,
    paddingHorizontal: 12,
  },
  triggerText: { flexShrink: 1, color: "#467153", fontWeight: "800" },
  panel: { backgroundColor: "#FFFDF7", borderColor: "#E6E2D7", borderWidth: 1, borderRadius: 12, marginTop: 4, padding: 4 },
  search: { minHeight: 44, paddingHorizontal: 10, color: "#283B32", borderBottomWidth: 1, borderBottomColor: "#E6E2D7" },
  list: { maxHeight: 180 },
  option: { minHeight: 44, justifyContent: "center", paddingHorizontal: 10, borderRadius: 8 },
  selected: { backgroundColor: "#DEEBDF" },
  optionText: { color: "#283B32", fontWeight: "600" },
  empty: { padding: 10, color: "#586455" },
});
