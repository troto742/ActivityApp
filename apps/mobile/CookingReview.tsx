import { useState } from "react";
import { ActivityIndicator, Modal, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { useMutation, useQuery } from "@tanstack/react-query";
import { AccessibleButton } from "./AccessibleButton";

type CookingIngredient = {
  id: string;
  name: string;
  unit: string;
  required: number;
  available: number;
  productId?: string | null;
};

export type CookingPreview = { cookedAt?: string | null; items: CookingIngredient[] };
export type Consumption = { id: string; quantity: number }[];
export type CookingResult = { cookedAt: string; alreadyCooked: boolean };

const format = new Intl.NumberFormat("es-ES", { maximumFractionDigits: 6 });
const quantityOf = (value: string) => value.trim() ? Number(value.replace(",", ".")) : 0;
const initialAmount = (item: CookingIngredient) =>
  String(Math.min(item.required, item.available, 100_000));

export function CookingReview({ title, homeId, mealId, onLoad, onConfirm, onDone, onClose }: {
  title: string;
  homeId: string;
  mealId: string;
  onLoad: () => Promise<CookingPreview>;
  onConfirm: (items: Consumption) => Promise<CookingResult>;
  onDone: (result: CookingResult, hasConsumption: boolean) => void;
  onClose: () => void;
}) {
  const [quantities, setQuantities] = useState<Record<string, string>>({});
  const preview = useQuery({ queryKey: ["cooking-preview", homeId, mealId], queryFn: onLoad, gcTime: 0 });
  const save = useMutation({
    mutationFn: onConfirm,
    onSuccess: (result, items) => onDone(result, items.length > 0),
  });
  const rows = (preview.data?.items ?? []).map((item) => {
    const editable = !!item.productId && item.available > 0;
    const value = quantities[item.id] ?? initialAmount(item);
    const amount = editable ? quantityOf(value) : 0;
    return { ...item, value, amount, editable, valid: amount >= 0 && amount <= Math.min(item.available, 100_000) };
  });
  const selected = rows.filter((item) => item.amount > 0).map(({ id, amount }) => ({ id, quantity: amount }));
  const alreadyCooked = preview.data?.cookedAt;
  const canConfirm = !!preview.data && !preview.isFetching && !preview.isError && rows.every((item) => item.valid);
  const reload = () => {
    setQuantities({});
    save.reset();
    void preview.refetch();
  };
  const busy = save.isPending;

  return (
    <Modal visible transparent animationType="fade" onRequestClose={() => { if (!busy) onClose(); }}>
      <View style={styles.backdrop}>
        <View style={styles.card}>
          <Text accessibilityRole="header" style={styles.title}>Registrar plato cocinado</Text>
          <Text style={styles.name}>{title}</Text>
          {preview.isFetching && <ActivityIndicator />}
          {!!alreadyCooked && <Text style={styles.meta}>El plato ya figura como cocinado.</Text>}
          {preview.isSuccess && !alreadyCooked && (
            <Text style={styles.meta}>{rows.length
              ? "Revisa cuánto usaste del inventario. Pon 0 para omitir un ingrediente."
              : "Este plato no tiene ingredientes asociados. Puedes registrarlo como cocinado."}</Text>
          )}
          {rows.length > 0 && !alreadyCooked && (
            <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.rows}>
              {rows.map((item, index) => (
                <View key={item.id} style={styles.row}>
                  <View style={styles.rowText}>
                    <Text style={styles.name}>{item.name}</Text>
                    <Text style={styles.meta}>Receta: {format.format(item.required)} {item.unit}</Text>
                    <Text style={styles.meta}>{item.productId
                      ? `Disponible: ${format.format(item.available)} ${item.unit}`
                      : "Sin producto de inventario asociado"}</Text>
                    {!item.valid && <Text style={styles.error}>Introduce una cantidad entre 0 y {format.format(Math.min(item.available, 100_000))}.</Text>}
                  </View>
                  {item.editable && <TextInput accessibilityLabel={`Cantidad usada de ${item.name}, fila ${index + 1}`}
                    style={styles.input} keyboardType="decimal-pad" maxLength={20} value={item.value} editable={!busy}
                    onChangeText={(value) => setQuantities((current) => ({ ...current, [item.id]: value }))} />}
                </View>
              ))}
            </ScrollView>
          )}
          {(preview.error || save.error) && (
            <View>
              <Text style={styles.error} accessibilityLiveRegion="polite">
                {(save.error ?? preview.error)?.message ?? "No se pudo registrar el plato."}
              </Text>
              <AccessibleButton label="Volver a consultar el inventario" style={styles.secondary} textStyle={styles.secondaryText}
                disabled={busy || preview.isFetching} onPress={reload} />
            </View>
          )}
          <View style={styles.actions}>
            <AccessibleButton label={alreadyCooked ? "Cerrar" : "Cancelar"} style={styles.secondary} textStyle={styles.secondaryText}
              disabled={busy} onPress={() => alreadyCooked ? onDone({ cookedAt: alreadyCooked, alreadyCooked: true }, false) : onClose()} />
            {!alreadyCooked && <AccessibleButton label={selected.length ? "Confirmar consumo" : "Marcar sin descontar"}
              style={styles.primary} textStyle={styles.primaryText} busy={busy} disabled={!canConfirm}
              onPress={() => save.mutate(selected)} />}
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, padding: 14, justifyContent: "center", alignItems: "center", backgroundColor: "rgba(40,53,45,.38)" },
  card: { width: "100%", maxWidth: 520, maxHeight: "92%", padding: 14, gap: 8, borderRadius: 18, backgroundColor: "#FAF6ED" },
  title: { fontSize: 22, fontWeight: "900", color: "#283B32" },
  name: { fontSize: 15, fontWeight: "800", color: "#283B32" },
  meta: { color: "#5B6658", lineHeight: 19 },
  error: { color: "#8C3B29" },
  rows: { gap: 6 },
  row: { flexDirection: "row", alignItems: "center", gap: 8, padding: 8, borderRadius: 10, backgroundColor: "#FFFDF7" },
  rowText: { flex: 1, gap: 2 },
  input: { minHeight: 44, width: 84, paddingHorizontal: 8, borderWidth: 1, borderColor: "#DED9CA", borderRadius: 10, color: "#283B32" },
  actions: { flexDirection: "row", flexWrap: "wrap", justifyContent: "flex-end", gap: 8 },
  primary: { borderRadius: 10, paddingHorizontal: 12, backgroundColor: "#416450" },
  primaryText: { color: "#FFF", fontWeight: "800" },
  secondary: { borderRadius: 10, paddingHorizontal: 12, backgroundColor: "#E6EEE3" },
  secondaryText: { color: "#344D3F", fontWeight: "800" },
});
