import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";

export type SwitchableHome = { id: string; name: string; role: string };

export function HomeSwitcher({
  homes,
  activeHomeId,
  onSelect,
  onCreate,
}: {
  homes: SwitchableHome[];
  activeHomeId: string;
  onSelect: (homeId: string) => void;
  onCreate: () => void;
}) {
  return (
    <View style={styles.container}>
      <Text style={styles.label}>HOGARES</Text>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.options}
      >
        {homes.map((home) => {
          const selected = home.id === activeHomeId;
          return (
            <Pressable
              key={home.id}
              accessibilityRole="radio"
              accessibilityLabel={`Cambiar a ${home.name}`}
              accessibilityHint={`Rol ${home.role}`}
              accessibilityState={{ selected }}
              style={[styles.option, selected && styles.selectedOption]}
              onPress={() => onSelect(home.id)}
            >
              <Text style={[styles.optionText, selected && styles.selectedText]}>
                {home.name}
              </Text>
            </Pressable>
          );
        })}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Crear otro hogar"
          style={styles.createOption}
          onPress={onCreate}
        >
          <Text style={styles.createText}>＋ Nuevo</Text>
        </Pressable>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { marginBottom: 8 },
  label: {
    color: "#69776F",
    fontSize: 11,
    fontWeight: "800",
    letterSpacing: 1.2,
    marginBottom: 6,
  },
  options: { gap: 8, paddingRight: 8 },
  option: {
    minHeight: 44,
    justifyContent: "center",
    borderRadius: 14,
    borderWidth: 1,
    borderColor: "#D8DED9",
    paddingHorizontal: 14,
    backgroundColor: "#FFF",
  },
  selectedOption: { borderColor: "#2F6A4F", backgroundColor: "#DDEBE2" },
  optionText: { color: "#526159", fontWeight: "700" },
  selectedText: { color: "#18392B" },
  createOption: {
    minHeight: 44,
    justifyContent: "center",
    borderRadius: 14,
    paddingHorizontal: 14,
    backgroundColor: "#E9E7DF",
  },
  createText: { color: "#405148", fontWeight: "800" },
});
