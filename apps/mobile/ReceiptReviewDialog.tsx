import { useRef, useState } from "react";
import { ActivityIndicator, Image, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { CameraView, useCameraPermissions } from "expo-camera";
import * as DocumentPicker from "expo-document-picker";
import { useMutation } from "@tanstack/react-query";
import { AccessibleButton } from "./AccessibleButton";
import { QuickChoices } from "./QuickChoices";

type ReceiptLine = { name: string; quantity: number; unit: string; lineTotal: number };
type EditableLine = { id: number; name: string; quantity: string; unit: string; lineTotal: string; needsReview?: boolean };
type Photo = { uri: string; file?: File; name: string; type: string };
export type ParsedReceipt = {
  merchant?: string | null;
  occurredOn?: string | null;
  reportedTotal?: number | null;
  lines: (ReceiptLine & { needsReview?: boolean })[];
};
export type ReviewedReceipt = { merchant: string; occurredOn: string; totalPaid: number; lines: ReceiptLine[] };
export type ReceiptImportResult = { id: string; budgetEntryId: string; totalPaid: number };

const money = new Intl.NumberFormat("es-ES", { style: "currency", currency: "EUR" });
const quantityNumber = (value: string) => /^\d+(?:[.,]\d+)?$/.test(value.trim()) ? Number(value.replace(",", ".")) : NaN;
const currencyNumber = (value: string) => /^\d+(?:[.,]\d{1,2})?$/.test(value.trim()) ? Number(value.replace(",", ".")) : NaN;
const validMoney = (value: number) => value >= 0 && value <= 100_000;

function validDate(value: string) {
  const year = Number(value.slice(0, 4));
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || year < 2000 || year > 2100) return false;
  const date = new Date(`${value}T12:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function ReceiptReviewDialog({ today, inventoryNames, scan, confirm, onDone, onClose }: {
  today: string;
  inventoryNames: string[];
  scan: (payload: FormData) => Promise<ParsedReceipt>;
  confirm: (receipt: ReviewedReceipt) => Promise<ReceiptImportResult>;
  onDone: (result: ReceiptImportResult) => void;
  onClose: () => void;
}) {
  const [permission, askPermission] = useCameraPermissions();
  const camera = useRef<CameraView>(null);
  const nextId = useRef(1);
  const [stage, setStage] = useState<"source" | "camera" | "review">("source");
  const [cameraReady, setCameraReady] = useState(false);
  const [capturing, setCapturing] = useState(false);
  const [photo, setPhoto] = useState<Photo>();
  const [showPhoto, setShowPhoto] = useState(false);
  const [aspect, setAspect] = useState<number>();
  const [sourceError, setSourceError] = useState("");
  const [merchant, setMerchant] = useState("");
  const [occurredOn, setOccurredOn] = useState(today);
  const [reportedTotal, setReportedTotal] = useState<number>();
  const [paid, setPaid] = useState<string>();
  const [lines, setLines] = useState<EditableLine[]>([]);
  const [expanded, setExpanded] = useState<number>();
  const scanTicket = useMutation({
    mutationFn: async (image: Photo) => {
      const form = new FormData();
      if (Platform.OS === "web") {
        const file = image.file ?? await fetch(image.uri).then((response) => response.blob());
        if (!file) throw new Error("No se pudo abrir la foto del ticket.");
        form.append("file", file, image.name);
      } else {
        form.append("file", { uri: image.uri, name: image.name, type: image.type } as unknown as Blob);
      }
      return scan(form);
    },
    onSuccess: (parsed) => {
      setMerchant(parsed.merchant ?? "");
      setOccurredOn(parsed.occurredOn || today);
      setReportedTotal(parsed.reportedTotal ?? undefined);
      setPaid(parsed.reportedTotal != null ? parsed.reportedTotal.toFixed(2) : undefined);
      setLines(parsed.lines.map((line) => ({
        id: nextId.current++, name: line.name, quantity: String(line.quantity), unit: line.unit, lineTotal: line.lineTotal.toFixed(2),
        needsReview: line.needsReview,
      })));
    },
  });
  const save = useMutation({ mutationFn: confirm, onSuccess: onDone });
  const busy = capturing || scanTicket.isPending || save.isPending;
  const candidates = lines.map((row) => ({
    name: row.name.trim(), unit: row.unit.trim(), quantity: quantityNumber(row.quantity), lineTotal: currencyNumber(row.lineTotal),
  }));
  const subtotalCents = candidates.reduce((sum, line) => sum + (validMoney(line.lineTotal) ? Math.round(line.lineTotal * 100) : 0), 0);
  const totalPaid = currencyNumber(paid ?? (subtotalCents / 100).toFixed(2));
  const canSave = !busy && validMoney(totalPaid) && totalPaid > 0 && validDate(occurredOn) && candidates.length > 0 &&
    candidates.every((item) => item.name.length > 0 && item.name.length <= 120 && item.quantity > 0 && item.quantity <= 100_000 &&
      item.unit.length > 0 && item.unit.length <= 30 && validMoney(item.lineTotal));
  const setLine = (id: number, patch: Partial<EditableLine>) => setLines((current) =>
    current.map((line) => line.id === id ? { ...line, ...patch } : line));
  const resetReview = () => {
    setLines([]);
    setExpanded(undefined);
    setPaid(undefined);
    setReportedTotal(undefined);
    setMerchant("");
    setOccurredOn(today);
    setShowPhoto(false);
    setSourceError("");
    scanTicket.reset();
    save.reset();
  };
  const readPhoto = (image: Photo) => {
    resetReview();
    setPhoto(image);
    setAspect(undefined);
    setStage("review");
    Image.getSize(image.uri, (width, height) => setAspect(width / height), () => {});
    scanTicket.mutate(image);
  };
  const openFile = async () => {
    try {
      const result = await DocumentPicker.getDocumentAsync({ type: ["image/jpeg", "image/png"], copyToCacheDirectory: true });
      if (!result.canceled) {
        const asset = result.assets[0];
        readPhoto({ uri: asset.uri, file: asset.file, name: asset.name, type: asset.mimeType ?? "image/jpeg" });
      }
    } catch {
      setSourceError("No se pudo abrir la imagen.");
    }
  };
  const takePhoto = async () => {
    if (!camera.current || !cameraReady || busy) return;
    setCapturing(true);
    try {
      const image = await camera.current.takePictureAsync({ quality: 0.7, shutterSound: false });
      if (image?.uri) readPhoto({ uri: image.uri, name: "ticket.jpg", type: "image/jpeg" });
    } catch {
      setSourceError("No se pudo tomar la foto. Vuelve a intentarlo.");
    } finally {
      setCapturing(false);
    }
  };
  const addLine = () => {
    const id = nextId.current++;
    setLines((current) => [...current, { id, name: "", quantity: "1", unit: "unidad", lineTotal: "" }]);
    setExpanded(id);
  };
  const goBack = () => {
    if (busy) return;
    if (stage === "source") onClose();
    else {
      resetReview();
      setPhoto(undefined);
      setStage("source");
    }
  };

  return (
    <Modal visible transparent animationType="fade" onRequestClose={goBack}>
      <View style={styles.backdrop}>
        <View style={styles.card}>
          <Text style={styles.title} accessibilityRole="header">{stage === "review" ? "Revisar ticket" : "Escanear ticket"}</Text>
          {!!sourceError && <Text style={styles.error} accessibilityLiveRegion="polite">{sourceError}</Text>}
          {stage === "source" && (
            <View style={styles.content}>
              <AccessibleButton label="Hacer foto" style={styles.primary} textStyle={styles.primaryText}
                onPress={() => { setCameraReady(false); setSourceError(""); setStage("camera"); }} />
              <AccessibleButton label="Elegir foto del ticket" style={styles.secondary} textStyle={styles.secondaryText}
                onPress={() => void openFile()} />
              <AccessibleButton label="Introducir ticket a mano" style={styles.secondary} textStyle={styles.secondaryText}
                onPress={() => { resetReview(); setStage("review"); addLine(); }} />
            </View>
          )}
          {stage === "camera" && (
            <>
              {permission?.granted ? (
                <View style={styles.cameraFrame}>
                  <CameraView ref={camera} facing="back" onCameraReady={() => setCameraReady(true)}
                    onMountError={() => setSourceError("La cámara no está disponible. Puedes elegir una foto.")}
                    style={StyleSheet.absoluteFill} />
                </View>
              ) : (
                <AccessibleButton label="Permitir cámara" style={styles.secondary} textStyle={styles.secondaryText}
                  onPress={() => void askPermission()} />
              )}
              {permission?.granted && <AccessibleButton label="Fotografiar ticket" busy={capturing} disabled={!cameraReady}
                style={styles.primary} textStyle={styles.primaryText} onPress={() => void takePhoto()} />}
            </>
          )}
          {stage === "review" && (
            <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>
              {scanTicket.isPending && <View style={styles.row}><ActivityIndicator /><Text style={styles.meta}>Leyendo el ticket…</Text></View>}
              {!!scanTicket.error && <Text style={styles.error} accessibilityLiveRegion="polite">{scanTicket.error.message}</Text>}
              {!busy && !lines.length && <Text style={styles.meta}>Añade las líneas que falten o vuelve a fotografiar el ticket.</Text>}
              {photo && <AccessibleButton label={showPhoto ? "Ocultar foto" : "Ver foto original"} aria-expanded={showPhoto}
                style={styles.secondary} textStyle={styles.secondaryText} onPress={() => setShowPhoto(!showPhoto)} />}
              {photo && showPhoto &&
                <Image source={{ uri: photo.uri }} accessibilityLabel="Foto del ticket" resizeMode="contain"
                  style={[styles.photo, aspect ? { aspectRatio: aspect } : {}]} />}
              {!scanTicket.isPending && <>
                <TextInput value={merchant} onChangeText={setMerchant} placeholder="Comercio" accessibilityLabel="Comercio"
                  editable={!busy} maxLength={90} style={styles.input} />
                <Text style={styles.meta}>Fecha del ticket (AAAA-MM-DD)</Text>
                <TextInput value={occurredOn} onChangeText={setOccurredOn} accessibilityLabel="Fecha del ticket"
                  editable={!busy} maxLength={10} style={styles.input} />
                <Text style={styles.subtitle} accessibilityRole="header">Productos</Text>
                {lines.map((line, index) => {
                  const position = index + 1;
                  const edited = expanded === line.id;
                  return <View key={line.id} style={styles.line}>
                    <Pressable accessibilityRole="button" aria-expanded={edited}
                      accessibilityLabel={`Editar producto ${position}${line.name ? `: ${line.name}` : ""}`}
                      style={styles.lineHeader} onPress={() => setExpanded(edited ? undefined : line.id)}>
                      <View style={styles.flex}>
                        <Text style={styles.subtitle}>{line.name || "Nuevo producto"}</Text>
                        <Text style={styles.meta}>{line.quantity} {line.unit} · {validMoney(currencyNumber(line.lineTotal))
                          ? money.format(currencyNumber(line.lineTotal)) : "Importe pendiente"}</Text>
                        {line.needsReview && <Text style={styles.error}>Comprueba la cantidad y el importe.</Text>}
                      </View>
                      <Text style={styles.secondaryText}>{edited ? "⌃" : "⌄"}</Text>
                    </Pressable>
                    {edited && <>
                      <TextInput value={line.name} onChangeText={(name) => setLine(line.id, { name })} placeholder="Producto"
                        accessibilityLabel={`Producto ${position}`} maxLength={120} style={styles.input} editable={!busy} />
                      {!!inventoryNames.length && !busy && <QuickChoices label="Elegir del inventario" options={inventoryNames}
                        onChoose={(name) => setLine(line.id, { name })} />}
                      <View style={styles.row}>
                        <View style={styles.flex}><Text style={styles.meta}>Cantidad</Text><TextInput value={line.quantity}
                          onChangeText={(quantity) => setLine(line.id, { quantity, needsReview: false })} keyboardType="decimal-pad" maxLength={14}
                          accessibilityLabel={`Cantidad del producto ${position}`} style={styles.input} editable={!busy} /></View>
                        <View style={styles.flex}><Text style={styles.meta}>Unidad</Text><TextInput value={line.unit}
                          onChangeText={(unit) => setLine(line.id, { unit })} maxLength={30}
                          accessibilityLabel={`Unidad del producto ${position}`} style={styles.input} editable={!busy} /></View>
                      </View>
                      {!busy && <QuickChoices label="Elegir unidad" options={["unidad", "kg", "g", "l", "ml", "paquete"]}
                        onChoose={(unit) => setLine(line.id, { unit })} />}
                      <Text style={styles.meta}>Importe de la línea (€)</Text>
                      <TextInput value={line.lineTotal} onChangeText={(lineTotal) => setLine(line.id, { lineTotal, needsReview: false })}
                        keyboardType="decimal-pad" maxLength={10} accessibilityLabel={`Importe del producto ${position}`}
                        style={styles.input} editable={!busy} />
                      <AccessibleButton label={`Quitar producto ${position}`} disabled={busy} style={styles.secondary}
                        textStyle={styles.secondaryText} onPress={() => setLines((current) => current.filter((entry) => entry.id !== line.id))} />
                    </>}
                  </View>;
                })}
                <AccessibleButton label="Añadir producto al ticket" disabled={busy || lines.length >= 100}
                  style={styles.secondary} textStyle={styles.secondaryText} onPress={addLine} />
                <Text style={styles.meta}>Suma de productos: {money.format(subtotalCents / 100)}</Text>
                {reportedTotal != null && <Text style={styles.meta}>Total leído en la foto: {money.format(reportedTotal)}</Text>}
                <Text style={styles.subtitle}>Total pagado (€)</Text>
                <TextInput value={paid ?? (subtotalCents / 100).toFixed(2)} onChangeText={setPaid} keyboardType="decimal-pad"
                  accessibilityLabel="Total pagado" maxLength={10} style={styles.input} editable={!busy} />
                {validMoney(totalPaid) && Math.round(totalPaid * 100) !== subtotalCents &&
                  <Text style={styles.meta}>Se usará el total pagado para el gasto. Comprueba los descuentos o las líneas que falten.</Text>}
                {save.error && <Text style={styles.error} accessibilityLiveRegion="polite">{save.error.message}</Text>}
              </>}
            </ScrollView>
          )}
          <View style={styles.actions}>
            <AccessibleButton label={stage === "source" ? "Cancelar" : "Volver"} disabled={busy} style={styles.secondary}
              textStyle={styles.secondaryText} onPress={goBack} />
            {stage === "review" && <AccessibleButton label="Confirmar entrada y gasto" disabled={!canSave} busy={save.isPending}
              style={styles.primary} textStyle={styles.primaryText}
              onPress={() => save.mutate({ merchant: merchant.trim(), occurredOn, totalPaid, lines: candidates })} />}
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, padding: 14, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(40,53,45,.38)" },
  card: { width: "100%", maxWidth: 520, maxHeight: "94%", padding: 14, gap: 8, borderRadius: 18, backgroundColor: "#FAF6ED" },
  title: { color: "#283B32", fontSize: 22, fontWeight: "900" },
  subtitle: { color: "#283B32", fontWeight: "800" },
  content: { gap: 8 },
  cameraFrame: { width: "100%", height: 280, backgroundColor: "#283B32", borderRadius: 10, overflow: "hidden" },
  photo: { width: "100%", aspectRatio: 0.75, backgroundColor: "#E6EEE3", borderRadius: 10 },
  row: { flexDirection: "row", alignItems: "center", gap: 8 },
  flex: { flex: 1 },
  line: { gap: 6, backgroundColor: "#FFFDF7", borderRadius: 10, padding: 8 },
  lineHeader: { minHeight: 44, flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 8 },
  meta: { color: "#5B6658", lineHeight: 20 },
  error: { color: "#8C3B29" },
  input: { minHeight: 44, paddingHorizontal: 10, borderWidth: 1, borderColor: "#DED9CA", borderRadius: 10, color: "#283B32", backgroundColor: "#FFFDF7" },
  actions: { flexDirection: "row", flexWrap: "wrap", justifyContent: "flex-end", gap: 8 },
  primary: { paddingHorizontal: 12, borderRadius: 10, backgroundColor: "#416450" },
  primaryText: { color: "#FFF", fontWeight: "800", textAlign: "center" },
  secondary: { paddingHorizontal: 10, borderRadius: 10, backgroundColor: "#E6EEE3" },
  secondaryText: { color: "#344D3F", fontWeight: "800", textAlign: "center" },
});
