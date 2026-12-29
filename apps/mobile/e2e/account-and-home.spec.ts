import { expect, test } from "@playwright/test";

test("una persona crea su cuenta y hogar y puede volver a entrar", async ({
  page,
}) => {
  const suffix = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const email = `e2e-${suffix}@example.com`;
  const password = "contraseña-e2e-segura";
  const homeName = `Hogar E2E ${suffix}`;

  await page.goto("/");
  await page.getByRole("button", { name: "Crear una cuenta" }).click();
  await page.getByLabel("Nombre", { exact: true }).fill("Persona E2E");
  await page.getByLabel("Correo electrónico", { exact: true }).fill(email);
  await page.getByLabel("Contraseña", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Crear cuenta" }).click();

  await expect(page.getByRole("heading", { name: "Crea tu hogar" })).toBeVisible();
  await page.getByLabel("Nombre del hogar").fill(homeName);
  await page.getByRole("button", { name: "Crear hogar", exact: true }).click();

  await page.setViewportSize({ width: 360, height: 640 });
  await expect(page.getByRole("heading", { name: homeName })).toBeVisible();
  const tabs = page.getByRole("tablist", { name: "Navegación principal" });
  await expect(tabs).toBeInViewport({ ratio: 1 });
  const shortcuts = page.getByRole("button", { name: "Más opciones del hogar" });
  await expect(shortcuts).toHaveAttribute("aria-expanded", "false");
  await shortcuts.click();
  await expect(shortcuts).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByRole("button", { name: "Abrir miembros y roles" })).toBeVisible();
  await expect(tabs).toBeInViewport({ ratio: 1 });
  await shortcuts.click();
  const logoutButton = page.getByRole("button", { name: "Cerrar sesión" });
  await expect(logoutButton).toBeVisible();
  await logoutButton.click();

  await expect(
    page.getByRole("heading", { name: "Tu hogar, más fácil de cuidar." }),
  ).toBeVisible();
  await page.getByLabel("Correo electrónico", { exact: true }).fill(email);
  await page.getByLabel("Contraseña", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Entrar" }).click();

  await expect(page.getByRole("heading", { name: homeName })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Hoy", exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Nueva tarea o rutina" }).click();
  await page.getByRole("button", { name: "Seleccionar una tarea habitual" }).click();
  await page.getByRole("button", { name: "Poner la lavadora", exact: true }).click();
  await page.getByRole("button", { name: "Repetición · No repetir" }).click();
  await page.getByRole("button", { name: "Cada semana", exact: true }).click();
  await page.getByRole("button", { name: "Crear", exact: true }).click();
  await page.getByRole("button", { name: "Completar Poner la lavadora", exact: true }).click();
  await expect(page.getByText("Tarea completada.", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Completar Poner la lavadora" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Rutinas activas (1)" })).toBeVisible();

  await page.getByRole("button", { name: "Nueva tarea o rutina" }).click();
  await page.getByRole("button", { name: "Seleccionar una tarea habitual" }).click();
  await page.getByRole("button", { name: "Sacar la basura", exact: true }).click();
  await page.getByRole("button", { name: "Crear", exact: true }).click();
  await page.getByRole("button", { name: "Aplazar Sacar la basura a mañana", exact: true }).click();
  await expect(page.getByText("Tarea aplazada a mañana.", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Completar Sacar la basura" })).toHaveCount(0);

  await page.getByRole("tab", { name: "Inventario", exact: true }).click();
  await page.getByRole("button", { name: "Añadir producto", exact: true }).click();
  await page.getByRole("textbox", { name: "Nombre del producto", exact: true }).fill("Harina E2E");
  await page.getByRole("textbox", { name: "Cantidad inicial", exact: true }).fill("1,5");
  await page.getByRole("button", { name: "Crear", exact: true }).click();
  await page.getByRole("button", { name: "Retirar stock de Harina E2E" }).click();
  await page.getByRole("textbox", { name: "Cantidad del ajuste" }).fill("0,5");
  await page.getByRole("button", { name: "Guardar ajuste" }).click();
  await expect(page.getByText("Stock actualizado.", { exact: true })).toBeVisible();
  page.once("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: "Borrar Harina E2E", exact: true }).click();
  await expect(page.getByText("Inventario vacío", { exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Añadir producto", exact: true }).click();
  await page.getByRole("button", { name: "Catálogo de productos" }).click();
  await page.getByRole("textbox", { name: "Buscar en catálogo de productos" }).fill("detergente");
  await page.getByRole("button", { name: "Detergente para ropa", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "Nombre del producto", exact: true })).toHaveValue("Detergente para ropa");
  await page.getByRole("button", { name: "Elegir ubicación de inventario" }).click();
  await page.getByRole("button", { name: "Lavadero", exact: true }).click();
  await page.getByRole("button", { name: "Crear", exact: true }).click();
  await expect(page.getByText("Detergente para ropa", { exact: true })).toBeVisible();
  await expect(page.getByText("Lavadero", { exact: false })).toBeVisible();

  await page.getByRole("tab", { name: "Menú", exact: true }).click();
  await page.getByRole("button", { name: "Añadir plato a Cena", exact: true }).click();
  await page.getByRole("button", { name: "Platos habituales y anteriores" }).click();
  await page.getByRole("button", { name: "Tortilla de patatas", exact: true }).click();
  await page.getByRole("button", { name: "Guardar", exact: true }).click();
  await expect(page.getByText("Tortilla de patatas", { exact: true })).toBeVisible();

  await shortcuts.click();
  await page.getByRole("button", { name: "Abrir compras", exact: true }).click();
  for (const listName of ["Compra semanal", "Supermercado"]) {
    await page.getByRole("button", { name: "Crear lista", exact: true }).click();
    await page.getByRole("button", { name: "Nombres habituales de listas" }).click();
    await page.getByRole("button", { name: listName, exact: true }).click();
    await page.getByRole("button", { name: "Crear", exact: true }).click();
    await page.getByRole("button", { name: `Añadir producto a ${listName}`, exact: true }).click();
    if (listName === "Compra semanal") {
      await page.getByRole("button", { name: "Catálogo de compras" }).click();
      await page.getByRole("textbox", { name: "Buscar en catálogo de compras" }).fill("Leche");
    } else {
      await page.getByRole("button", { name: "Repetir un artículo de tus listas" }).click();
    }
    await page.getByRole("button", { name: "Leche", exact: true }).click();
    await page.getByRole("button", { name: "Cerrar selector de compras", exact: true }).click();
    const expectedItems = listName === "Compra semanal" ? 1 : 2;
    await expect(page.getByText("Leche", { exact: true })).toHaveCount(expectedItems);
  }
});
