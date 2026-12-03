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
  container: { marginBottom: 18 },
  label: {
    color: "#8B778F",
    fontSize: 11,
    fontWeight: "800",
    letterSpacing: 1.2,
    marginBottom: 6,
  },
  options: { gap: 8, paddingRight: 8 },
  option: {
    minHeight: 44,
    justifyContent: "center",
    borderRadius: 18,
    borderWidth: 1,
    borderColor: "#E9DDEB",
    paddingHorizontal: 14,
    backgroundColor: "#FFFDFE",
  },
  selectedOption: { borderColor: "#B696C9", backgroundColor: "#EADCF3" },
  optionText: { color: "#766779", fontWeight: "700" },
  selectedText: { color: "#4B3954" },
  createOption: {
    minHeight: 44,
    justifyContent: "center",
    borderRadius: 18,
    paddingHorizontal: 14,
    backgroundColor: "#F6E4ED",
  },
  createText: { color: "#785779", fontWeight: "800" },
});
