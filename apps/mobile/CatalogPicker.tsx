import { useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import {
  normalizeShoppingName, productCatalog, productCategories, shoppingFoodPresets,
  type CatalogProduct, type ProductCategory,
} from "./shoppingPresets";

export function CatalogPicker({
  label, onChoose, addedNames = [], disabled = false, keepOpen = false,
}: {
  label: string;
  onChoose: (product: CatalogProduct) => void;
  addedNames?: string[];
  disabled?: boolean;
  keepOpen?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState<ProductCategory>("Alimentación");
  const [group, setGroup] = useState("");
  const searchKey = normalizeShoppingName(search);
  const groups = shoppingFoodPresets.filter((item) => (item.category ?? "Alimentación") === category);
  const activeGroup = group || groups[0]?.title;
  const added = new Set(addedNames.map(normalizeShoppingName));
  const results = !open ? [] : productCatalog.filter((product) => searchKey
    ? normalizeShoppingName(`${product.name} ${product.group} ${product.category}`).includes(searchKey)
    : product.group === activeGroup);
  return (
    <View>
      <Pressable accessibilityRole="button" aria-expanded={open} style={styles.trigger} onPress={() => setOpen(!open)}>
        <Text style={styles.title}>{label}</Text>
        <Text aria-hidden style={styles.title}>{open ? "⌃" : "⌄"}</Text>
      </Pressable>
      {open && (
        <View style={styles.panel}>
          <TextInput accessibilityLabel={`Buscar en ${label.toLowerCase()}`}
            value={search} onChangeText={setSearch} placeholder="Buscar por producto o sección…" style={styles.input} />
          {!searchKey && <>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.ribbon} contentContainerStyle={styles.chips}>
              {productCategories.slice(0, -1).map((item) => (
                <Pressable key={item} accessibilityRole="button" aria-selected={category === item}
                  style={[styles.chip, category === item && styles.selected]} onPress={() => { setCategory(item); setGroup(""); }}>
                  <Text style={styles.title}>{item}</Text>
                </Pressable>
              ))}
            </ScrollView>
            {groups.length > 1 && <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.ribbon} contentContainerStyle={styles.chips}>
              {groups.map((item) => (
                <Pressable key={item.title} accessibilityRole="button" aria-selected={item.title === activeGroup}
                  style={[styles.chip, item.title === activeGroup && styles.selected]} onPress={() => setGroup(item.title)}>
                  <Text style={styles.title}>{item.title}</Text>
                </Pressable>
              ))}
            </ScrollView>}
          </>}
          <ScrollView nestedScrollEnabled keyboardShouldPersistTaps="handled" style={styles.results}>
            {results.slice(0, 60).map((product) => {
              const exists = added.has(normalizeShoppingName(product.name));
              return (
                <Pressable key={product.name} accessibilityRole="button"
                  accessibilityLabel={exists ? `${product.name}, ya añadido` : product.name}
                  disabled={disabled || exists} style={styles.row} onPress={() => {
                    onChoose(product);
                    if (!keepOpen) { setOpen(false); setSearch(""); }
                  }}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.title}>{product.name}</Text>
                    {!!searchKey && <Text style={styles.meta}>{product.group}</Text>}
                  </View>
                  <Text aria-hidden style={styles.title}>{exists ? "✓" : "+"}</Text>
                </Pressable>
              );
            })}
            {!results.length && <Text style={styles.meta}>No hay productos con esa búsqueda.</Text>}
            {results.length > 60 && <Text style={styles.meta}>Escribe un nombre más concreto para ver todos los resultados.</Text>}
          </ScrollView>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  trigger: { minHeight: 44, flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 8, backgroundColor: "#E6EEE3", borderRadius: 12, paddingHorizontal: 12 },
  title: { color: "#344D3F", fontWeight: "800" },
  panel: { padding: 6, gap: 6, backgroundColor: "#FFFDF7", borderColor: "#DED9CA", borderWidth: 1, borderRadius: 12 },
  input: { minHeight: 44, paddingHorizontal: 10, borderRadius: 8, backgroundColor: "#F5F0E5", color: "#283B32" },
  ribbon: { flexGrow: 0 },
  chips: { gap: 5, paddingRight: 4 },
  chip: { minHeight: 44, justifyContent: "center", paddingHorizontal: 9, borderRadius: 9, backgroundColor: "#F5F0E5" },
  selected: { backgroundColor: "#DCE9DB" },
  results: { maxHeight: 210, flexGrow: 0 },
  row: { minHeight: 44, flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 8, borderBottomWidth: 1, borderBottomColor: "#F0EBDF" },
  meta: { color: "#5B6658", fontSize: 12, lineHeight: 18 },
});
