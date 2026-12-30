import { Pressable, StyleSheet, Text, View } from "react-native";
import { AccessibleButton } from "./AccessibleButton";

type RotationMember = { userId: string; name: string };

export function RoutineRotationFields({ members, order, disabled, onChange }: {
  members: RotationMember[];
  order?: string[];
  disabled?: boolean;
  onChange: (order?: string[]) => void;
}) {
  const enabled = order !== undefined;
  const memberById = new Map(members.map((member) => [member.userId, member]));
  const selected = (order ?? []).flatMap((id) => {
    const member = memberById.get(id);
    return member ? [member] : [];
  });
  const changePosition = (index: number, step: -1 | 1) => {
    const ids = selected.map((member) => member.userId);
    [ids[index], ids[index + step]] = [ids[index + step], ids[index]];
    onChange(ids);
  };
  const toggle = (id: string, checked: boolean) => {
    const current = selected.map((member) => member.userId);
    onChange(checked ? current.filter((entry) => entry !== id) : [...current, id]);
  };

  return (
    <View style={styles.group}>
      <Pressable accessibilityRole="checkbox" accessibilityLabel="Repartir por turnos" aria-checked={enabled}
        accessibilityState={{ checked: enabled, disabled: disabled || (!enabled && members.length < 2) }}
        disabled={disabled || (!enabled && members.length < 2)} style={[styles.chip, enabled && styles.selected]}
        onPress={() => onChange(enabled ? undefined : [])}>
        <Text style={styles.label}>{enabled ? "✓ " : ""}Repartir por turnos</Text>
      </Pressable>
      {!enabled && members.length < 2 && <Text style={styles.meta}>Los turnos necesitan dos personas del hogar.</Text>}
      {enabled && (
        <>
          <Text style={styles.meta}>Elige al menos dos personas. La primera se encarga de este turno.</Text>
          <View style={styles.choices}>
            {members.map((member) => {
              const checked = selected.some((entry) => entry.userId === member.userId);
              return <Pressable key={member.userId} accessibilityRole="checkbox"
                accessibilityLabel={`Incluir a ${member.name} en los turnos`} aria-checked={checked}
                accessibilityState={{ checked, disabled }} disabled={disabled} onPress={() => toggle(member.userId, checked)}
                style={[styles.chip, checked && styles.selected]}>
                <Text style={styles.label}>{checked ? "✓ " : ""}{member.name}</Text>
              </Pressable>;
            })}
          </View>
          {selected.map((member, index) => (
            <View key={member.userId} style={styles.row}>
              <Text style={styles.position}>{index + 1}. {member.name}</Text>
              <AccessibleButton label={`Adelantar a ${member.name}`} disabled={disabled || index === 0} style={styles.move}
                onPress={() => changePosition(index, -1)}><Text style={styles.label}>↑</Text></AccessibleButton>
              <AccessibleButton label={`Retrasar a ${member.name}`} disabled={disabled || index === selected.length - 1} style={styles.move}
                onPress={() => changePosition(index, 1)}><Text style={styles.label}>↓</Text></AccessibleButton>
            </View>
          ))}
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  group: { gap: 6 },
  choices: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  chip: { alignSelf: "flex-start", minHeight: 44, justifyContent: "center", paddingHorizontal: 10, borderRadius: 9, backgroundColor: "#EEE9DB" },
  selected: { backgroundColor: "#DDE9DE" },
  label: { color: "#344D3F", fontWeight: "800", textAlign: "center" },
  meta: { color: "#5B6658", lineHeight: 19 },
  row: { flexDirection: "row", alignItems: "center", gap: 6, backgroundColor: "#FFFDF7", borderRadius: 9, paddingHorizontal: 6 },
  position: { flex: 1, color: "#283B32", paddingLeft: 4, fontWeight: "700" },
  move: { minWidth: 44, paddingHorizontal: 6, borderRadius: 9 },
});
