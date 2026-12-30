import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";
import { AccessibleButton } from "./AccessibleButton";

export type RecipeSuggestion = {
  recipeId: string | null;
  name: string;
  missing: { name: string; quantity: number; unit: string }[];
  expiring: { name: string; expiresOn: string }[];
};

type SuggestionCard = RecipeSuggestion & { details: string };

const quantity = new Intl.NumberFormat("es-ES", { maximumFractionDigits: 6 });
const date = new Intl.DateTimeFormat("es-ES", { day: "numeric", month: "short", timeZone: "UTC" });

export function RecipeSuggestionList({ cards, loading, refreshing, error, filtered, onRefresh, onOpen, onPlan }: {
  cards: SuggestionCard[];
  loading: boolean;
  refreshing: boolean;
  error?: string;
  filtered: boolean;
  onRefresh: () => void;
  onOpen: (suggestion: RecipeSuggestion) => void;
  onPlan: (suggestion: RecipeSuggestion) => void;
}) {
  const ready = cards.filter((card) => card.missing.length === 0);
  const nearlyReady = cards.filter((card) => card.missing.length > 0);
  const groups = [
    { title: "Puedes cocinar ya", cards: ready },
    { title: "Te faltan pocos ingredientes", cards: nearlyReady },
  ];

  return (
    <View style={styles.list}>
      <View style={styles.summary}>
        <Text style={styles.hint}>Cantidades para las raciones de cada receta. Primero verás las que aprovechan productos que caducan antes.</Text>
        <AccessibleButton label="Actualizar sugerencias" busy={refreshing} style={styles.refresh} textStyle={styles.refreshText} onPress={onRefresh} />
      </View>
      {loading && <ActivityIndicator />}
      {!!error && <Text style={styles.error} accessibilityLiveRegion="polite">{error}</Text>}
      {!loading && !error && !cards.length && (
        <Text style={styles.hint}>{filtered ? "No hay sugerencias con estos filtros."
          : "Aún no hay recetas que aprovechen lo que tienes y requieran tres ingredientes pendientes o menos."}</Text>
      )}
      {groups.filter((group) => group.cards.length > 0).map((group) => (
        <View key={group.title} style={styles.group}>
          <Text style={styles.heading} accessibilityRole="header">{group.title}</Text>
          <View style={styles.grid}>
            {group.cards.map((card) => (
              <View key={card.recipeId ?? card.name} style={styles.card}>
                <Pressable accessibilityRole="button" accessibilityLabel={`Ver sugerencia ${card.name}`} style={styles.details} onPress={() => onOpen(card)}>
                  <View style={styles.cardTitle}>
                    <Text style={styles.name}>{card.name}</Text>
                    <Text style={styles.chevron}>›</Text>
                  </View>
                  <Text style={styles.hint}>{card.details}</Text>
                  {card.expiring.length > 0 && <Text style={styles.expiry}>
                    Aprovecha {card.expiring.map((item) => `${item.name} (${date.format(new Date(`${item.expiresOn}T12:00:00Z`))})`).join(" · ")}
                  </Text>}
                  {card.missing.length > 0 && <Text style={styles.hint}>
                    Faltan {card.missing.map((item) => `${quantity.format(item.quantity)} ${item.unit} de ${item.name}`).join(" · ")}
                  </Text>}
                </Pressable>
                <AccessibleButton label={`Planificar ${card.name}`} style={styles.refresh} onPress={() => onPlan(card)}>
                  <Text style={styles.refreshText}>Planificar</Text>
                </AccessibleButton>
              </View>
            ))}
          </View>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  list: { gap: 12 },
  summary: { gap: 6 },
  group: { gap: 7 },
  grid: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  heading: { color: "#283B32", fontWeight: "900", fontSize: 17 },
  card: { flexGrow: 1, flexBasis: 240, gap: 5, padding: 11, borderRadius: 12, borderWidth: 1, borderColor: "#DED9CA", backgroundColor: "#FFFDF7" },
  details: { gap: 5 },
  cardTitle: { flexDirection: "row", alignItems: "center", gap: 6 },
  name: { flex: 1, color: "#283B32", fontWeight: "800", fontSize: 15 },
  chevron: { color: "#416450", fontSize: 20 },
  hint: { color: "#5B6658", lineHeight: 19 },
  expiry: { color: "#416450", fontWeight: "800", lineHeight: 19 },
  error: { color: "#8C3B29" },
  refresh: { alignSelf: "flex-start", paddingHorizontal: 10, borderRadius: 10, backgroundColor: "#E6EEE3" },
  refreshText: { color: "#344D3F", fontWeight: "800" },
});
