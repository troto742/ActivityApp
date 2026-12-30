import { useState } from "react";
import { ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { useMutation, useQuery } from "@tanstack/react-query";
import { AccessibleButton } from "./AccessibleButton";

type PendingPurchase = { listId: string; listName: string; isPurchased: boolean };
type ListChoice = { id: string; name: string };
export type RunOutPreview = {
  name: string;
  unit: string;
  stock: number;
  suggestedQuantity: number;
  lists: ListChoice[];
  usualListId: string | null;
  defaultListName: string;
  pending: PendingPurchase | null;
};
export type RunOutInput = { expectedStock: number; buyQuantity?: number; destinationListId?: string };
export type RunOutResult = { alreadyProcessed: boolean; added?: boolean; pending?: PendingPurchase };

const format = new Intl.NumberFormat("es-ES", { maximumFractionDigits: 8 });

export function RunOutDialog({ homeId, productId, productName, load, confirm, onDone, onClose }: {
  homeId: string;
  productId: string;
  productName: string;
  load: () => Promise<RunOutPreview>;
  confirm: (input: RunOutInput) => Promise<RunOutResult>;
  onDone: (result: RunOutResult) => void;
  onClose: () => void;
}) {
  const [quantity, setQuantity] = useState<string>();
  const [listId, setListId] = useState<string>();
  const [showChoices, setShowChoices] = useState(false);
  const query = useQuery({ queryKey: ["run-out-preview", homeId, productId], queryFn: load, gcTime: 0 });
  const save = useMutation({ mutationFn: confirm, onSuccess: onDone });
  const preview = query.data;
  const value = quantity ?? String(preview?.suggestedQuantity ?? "");
  const amount = Number(value.replace(",", "."));
  const destination = listId ?? preview?.usualListId ?? "";
  const destinationName = preview?.lists.find((list) => list.id === destination)?.name ?? preview?.defaultListName;
  const busy = save.isPending || query.isFetching;
  const canConfirm = !!preview && !query.isError && !busy && (preview.pending || (amount > 0 && amount <= 100_000));
  const error = query.error ?? save.error;
  const refresh = () => {
    save.reset();
    setQuantity(undefined);
    setListId(undefined);
    void query.refetch();
  };
  const submit = () => {
    if (!preview) return;
    save.mutate({
      expectedStock: preview.stock,
      buyQuantity: preview.pending ? undefined : amount,
      destinationListId: !preview.pending && destination ? destination : undefined,
    });
  };

  return (
    <Modal visible transparent animationType="fade" onRequestClose={() => { if (!save.isPending) onClose(); }}>
      <View style={styles.backdrop}>
        <View style={styles.card}>
          <Text style={styles.title} accessibilityRole="header">Se acabó</Text>
          <Text style={styles.name}>{preview?.name ?? productName}</Text>
          {query.isFetching && <ActivityIndicator />}
          {preview && (
            <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
              <Text style={styles.meta}>{preview.stock > 0
                ? `El stock pasará de ${format.format(preview.stock)} ${preview.unit} a cero, incluidos los lotes.`
                : "El producto ya figura como agotado."}</Text>
              {preview.pending ? (
                <Text style={styles.summary}>Ya está {preview.pending.isPurchased ? "por recibir" : "por comprar"} en «{preview.pending.listName}».</Text>
              ) : (
                <>
                  <Text style={styles.summary}>{destination ? `Añadir a «${destinationName}»` : `Crear la lista «${destinationName}»`}</Text>
                  {preview.lists.length > 0 && <AccessibleButton
                    label={showChoices ? "Ocultar listas" : "Cambiar lista habitual"}
                    aria-expanded={showChoices} disabled={busy} style={styles.secondary} textStyle={styles.secondaryText}
                    onPress={() => setShowChoices(!showChoices)} />}
                  {showChoices && (
                    <View style={styles.choices} accessibilityRole="radiogroup" accessibilityLabel="Lista habitual">
                      {preview.lists.map((list) => (
                        <Pressable key={list.id} accessibilityRole="radio" accessibilityLabel={list.name} aria-checked={destination === list.id}
                          style={[styles.choice, destination === list.id && styles.selected]} disabled={busy}
                          onPress={() => { setListId(list.id); setShowChoices(false); }}>
                          <Text style={styles.secondaryText}>{list.name}</Text>
                        </Pressable>
                      ))}
                    </View>
                  )}
                  {destination && destination !== preview.usualListId &&
                    <Text style={styles.meta}>Será la lista habitual del hogar.</Text>}
                  <Text style={styles.meta}>Cantidad para comprar ({preview.unit})</Text>
                  <TextInput value={value} onChangeText={setQuantity} accessibilityLabel="Cantidad para comprar"
                    keyboardType="decimal-pad" maxLength={20} style={styles.input} editable={!busy} />
                </>
              )}
            </ScrollView>
          )}
          {error && (
            <>
              <Text style={styles.error} accessibilityLiveRegion="polite">{error.message}</Text>
              <AccessibleButton label="Actualizar datos" disabled={busy} style={styles.secondary}
                textStyle={styles.secondaryText} onPress={refresh} />
            </>
          )}
          <View style={styles.actions}>
            <AccessibleButton label="Cancelar" disabled={save.isPending}
              style={styles.secondary} textStyle={styles.secondaryText} onPress={onClose} />
            <AccessibleButton label="Confirmar que se acabó" busy={save.isPending} disabled={!canConfirm}
              style={styles.primary} textStyle={styles.primaryText} onPress={submit} />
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
  name: { color: "#283B32", fontWeight: "800", fontSize: 16 },
  meta: { color: "#5B6658", lineHeight: 19 },
  content: { gap: 8 },
  summary: { color: "#344D3F", backgroundColor: "#E6EEE3", borderRadius: 10, padding: 9, fontWeight: "800" },
  choices: { gap: 5 },
  choice: { minHeight: 44, justifyContent: "center", paddingHorizontal: 10, borderRadius: 10, backgroundColor: "#FFFDF7" },
  selected: { backgroundColor: "#E6EEE3" },
  input: { minHeight: 44, paddingHorizontal: 10, borderWidth: 1, borderColor: "#DED9CA", borderRadius: 10, color: "#283B32", backgroundColor: "#FFFDF7" },
  actions: { flexDirection: "row", flexWrap: "wrap", justifyContent: "flex-end", gap: 8 },
  primary: { borderRadius: 10, paddingHorizontal: 12, backgroundColor: "#416450" },
  primaryText: { color: "#FFF", fontWeight: "800" },
  secondary: { borderRadius: 10, paddingHorizontal: 10, backgroundColor: "#EEE9DB" },
  secondaryText: { color: "#344D3F", fontWeight: "800" },
  error: { color: "#8C3B29" },
});
