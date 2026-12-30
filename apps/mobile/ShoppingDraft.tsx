import { useState } from "react";
import { Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { AccessibleButton } from "./AccessibleButton";
import { normalizeShoppingName } from "./shoppingPresets";

export type DraftProduct = { id: string; name: string; unit: string; quantity: number; productId?: string | null; note?: string };
export type DraftRows = { id: string; quantity: number }[];

const formatQuantity = new Intl.NumberFormat("es-ES", { maximumFractionDigits: 6 });
const quantityOf = (value: string) => value.trim() ? Number(value.replace(",", ".")) : NaN;
const unitInfo = (unit: string): [string, number] => {
  const key = normalizeShoppingName(unit);
  if (key === "kg") return ["mass", 1000];
  if (key === "g") return ["mass", 1];
  if (key === "l") return ["volume", 1000];
  if (key === "ml") return ["volume", 1];
  return [key, 1];
};

function stockFor(rows: DraftProduct[], inventory: DraftProduct[]) {
  const remaining = new Map(inventory.map((product) => [product.id, product.quantity]));
  return rows.map((row) => {
    const [unit, factor] = unitInfo(row.unit);
    const compatible = inventory.filter((product) => unitInfo(product.unit)[0] === unit);
    const match = row.productId
      ? compatible.find((product) => product.id === row.productId)
      : compatible.filter((product) => normalizeShoppingName(product.name) === normalizeShoppingName(row.name));
    const product = Array.isArray(match) ? (match.length === 1 ? match[0] : undefined) : match;
    if (!product) return 0;
    const [, productFactor] = unitInfo(product.unit);
    const stock = (remaining.get(product.id) ?? 0) * productFactor / factor;
    remaining.set(product.id, Math.max(0, (stock - row.quantity) * factor / productFactor));
    return stock;
  });
}

export function ShoppingDraft({
  name: initialName, rows, inventory, title, hint, coveredRows = [], busy, error, onRefresh, onClose, onSave,
}: {
  name: string;
  rows: DraftProduct[];
  inventory?: DraftProduct[];
  title?: string;
  hint?: string;
  coveredRows?: Pick<DraftProduct, "id" | "name" | "note">[];
  busy: boolean;
  error?: string;
  onRefresh?: () => void;
  onClose: () => void;
  onSave: (name: string, rows: DraftRows) => void;
}) {
  const [name, setName] = useState(initialName);
  const [quantities, setQuantities] = useState<Record<string, string>>({});
  const [excluded, setExcluded] = useState<string[]>([]);
  const [reserved, setReserved] = useState<string[]>([]);
  const [showCovered, setShowCovered] = useState(rows.length === 0);
  const draft = rows.map((row) => ({ ...row, quantity: quantityOf(quantities[row.id] ?? String(row.quantity)) }));
  const included = draft.filter((row) => !excluded.includes(row.id));
  const checkedStock = draft.filter((row) => !excluded.includes(row.id) || reserved.includes(row.id));
  const stock = stockFor(checkedStock.map((row) => ({ ...row, quantity: Number.isFinite(row.quantity) && row.quantity > 0 ? row.quantity : 0 })), inventory ?? []);
  const stockById = new Map(checkedStock.map((row, index) => [row.id, stock[index]]));
  const covered = included.filter((row) => row.quantity > 0 && (stockById.get(row.id) ?? 0) >= row.quantity).map((row) => row.id);
  const valid = !!name.trim() && included.length > 0 && included.every((row) => row.quantity > 0 && row.quantity <= 100_000);
  const setQuantity = (id: string, value: string) => setQuantities((current) => ({ ...current, [id]: value }));

  return (
    <Modal visible transparent animationType="fade" onRequestClose={() => { if (!busy) onClose(); }}>
      <View style={styles.backdrop}>
        <View style={styles.card}>
          <Text style={styles.title} accessibilityRole="header">{title ?? (inventory ? "Repetir compra" : "Preparar reposición")}</Text>
          {!!hint && <Text style={styles.meta}>{hint}</Text>}
          {rows.length > 0 && <TextInput accessibilityLabel="Nombre de la nueva lista" placeholder="Nombre de la lista"
            style={styles.input} maxLength={120} value={name} onChangeText={setName} editable={!busy} />}
          {inventory !== undefined && (
            <AccessibleButton
              label={`Quitar lo que ya tengo (${covered.length})`}
              disabled={!covered.length || busy} style={styles.secondary} textStyle={styles.secondaryText}
              onPress={() => {
                setExcluded((current) => [...current, ...covered]);
                setReserved((current) => [...current, ...covered]);
              }}
            />
          )}
          <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.rows}>
            {draft.map((row, index) => {
              const isIncluded = !excluded.includes(row.id);
              const available = stockById.get(row.id) ?? 0;
              return (
                <View key={row.id} style={styles.row}>
                  <Pressable
                    accessibilityRole="checkbox" accessibilityLabel={`Incluir ${row.name}, fila ${index + 1}`}
                    aria-checked={isIncluded} disabled={busy} style={styles.checkRow}
                    onPress={() => {
                      setExcluded((current) => isIncluded ? [...current, row.id] : current.filter((id) => id !== row.id));
                      if (!isIncluded) setReserved((current) => current.filter((id) => id !== row.id));
                    }}
                  >
                    <Text style={styles.check}>{isIncluded ? "✓" : "○"}</Text>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.name}>{row.name}</Text>
                      <Text style={styles.meta}>{isIncluded ? row.unit : "Fuera del borrador · toca para volver a incluir"}</Text>
                    </View>
                  </Pressable>
                  {isIncluded && <>
                    {!!row.note && <Text style={styles.meta}>{row.note}</Text>}
                    {available > 0 && <Text style={styles.meta}>Disponible: {formatQuantity.format(available)} {row.unit}{available >= row.quantity ? " · cubierto" : ""}</Text>}
                    <View style={styles.quantity}>
                      <Pressable accessibilityRole="button" accessibilityLabel={`Reducir cantidad de ${row.name}, fila ${index + 1}`}
                        style={styles.secondary} disabled={busy || !(row.quantity > 1)}
                        onPress={() => setQuantity(row.id, String(Number((row.quantity - 1).toPrecision(12))))}>
                        <Text style={styles.secondaryText}>−</Text>
                      </Pressable>
                      <TextInput accessibilityLabel={`Cantidad de ${row.name}, fila ${index + 1}`} keyboardType="decimal-pad"
                        style={[styles.input, styles.amount]} value={quantities[row.id] ?? String(rows[index].quantity)}
                        editable={!busy} onChangeText={(value) => setQuantity(row.id, value)} />
                      <Pressable accessibilityRole="button" accessibilityLabel={`Aumentar cantidad de ${row.name}, fila ${index + 1}`}
                        style={styles.secondary} disabled={busy || !(row.quantity < 100_000)}
                        onPress={() => setQuantity(row.id, String(Number((row.quantity + 1).toPrecision(12))))}>
                        <Text style={styles.secondaryText}>+</Text>
                      </Pressable>
                    </View>
                  </>}
                </View>
              );
            })}
            {coveredRows.length > 0 && (
              <>
                <AccessibleButton label={`Ingredientes cubiertos (${coveredRows.length})`} aria-expanded={showCovered}
                  style={styles.secondary} textStyle={styles.secondaryText} onPress={() => setShowCovered(!showCovered)} />
                {showCovered && coveredRows.map((row) => (
                  <View key={row.id} style={styles.row}>
                    <Text style={styles.name}>{row.name}</Text>
                    {!!row.note && <Text style={styles.meta}>{row.note}</Text>}
                  </View>
                ))}
              </>
            )}
          </ScrollView>
          {!!error && <Text accessibilityLiveRegion="polite" style={styles.error}>{error}</Text>}
          {!!error && onRefresh && <AccessibleButton label="Volver a calcular" busy={busy} style={styles.secondary}
            textStyle={styles.secondaryText} onPress={onRefresh} />}
          {rows.length > 0 && <Text style={styles.meta}>{included.length} de {rows.length} productos en la nueva lista</Text>}
          <View style={styles.actions}>
            <AccessibleButton label={rows.length ? "Cancelar" : "Cerrar"} disabled={busy} style={styles.secondary} textStyle={styles.secondaryText} onPress={onClose} />
            {rows.length > 0 && <AccessibleButton label="Guardar nueva lista" busy={busy} disabled={!valid} style={styles.primary} textStyle={styles.primaryText}
              onPress={() => onSave(name.trim(), included.map(({ id, quantity }) => ({ id, quantity })))} />}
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
  input: { minHeight: 44, paddingHorizontal: 10, borderWidth: 1, borderColor: "#DED9CA", borderRadius: 10, backgroundColor: "#FFFDF7", color: "#283B32" },
  rows: { gap: 7 },
  row: { borderWidth: 1, borderColor: "#DED9CA", borderRadius: 12, padding: 8, gap: 4, backgroundColor: "#FFFDF7" },
  checkRow: { minHeight: 44, flexDirection: "row", alignItems: "center", gap: 8 },
  check: { width: 25, textAlign: "center", fontSize: 21, color: "#416450", fontWeight: "800" },
  name: { fontWeight: "800", color: "#283B32" },
  meta: { color: "#5B6658", lineHeight: 20 },
  quantity: { flexDirection: "row", gap: 6, alignItems: "center" },
  amount: { width: 88 },
  actions: { flexDirection: "row", flexWrap: "wrap", justifyContent: "flex-end", gap: 8 },
  secondary: { minHeight: 44, justifyContent: "center", paddingHorizontal: 10, borderRadius: 10, backgroundColor: "#E6EEE3" },
  secondaryText: { color: "#344D3F", fontWeight: "800", textAlign: "center" },
  primary: { minHeight: 44, justifyContent: "center", paddingHorizontal: 14, borderRadius: 10, backgroundColor: "#416450" },
  primaryText: { color: "#FFF", fontWeight: "800" },
  error: { color: "#8C3B29" },
});
