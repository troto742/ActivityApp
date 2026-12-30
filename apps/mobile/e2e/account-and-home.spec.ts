import { expect, test } from "@playwright/test";

test.use({ timezoneId: "Europe/Madrid" });

test("una persona crea su cuenta y hogar y puede volver a entrar", async ({
  page,
  browser,
  baseURL,
}) => {
  test.setTimeout(60_000);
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

  const secondEmail = `routines-${suffix}@example.com`;
  await shortcuts.click();
  await page.getByRole("button", { name: "Abrir miembros y roles" }).click();
  const inviteEmail = page.getByLabel("Correo de la persona invitada");
  await inviteEmail.fill("correo-incorrecto");
  await page.getByRole("button", { name: "Crear invitación" }).click();
  await expect(page.getByText("El correo electrónico no es válido.")).toBeVisible();
  await inviteEmail.fill(secondEmail);
  await page.getByRole("button", { name: "Crear invitación" }).click();
  const inviteLink = page.getByLabel("Enlace de invitación creado");
  await expect(inviteLink).toBeVisible();
  const url = await inviteLink.innerText();
  expect(new URL(url).origin).toBe(new URL(baseURL!).origin);
  expect(new URL(url).hash).toMatch(/^#invite\?token=/);
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.getByRole("button", { name: "Copiar enlace" }).click();
  await expect(page.getByText("Enlace copiado.")).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(url);

  const guest = await browser.newPage();
  try {
    await guest.goto(url);
    await expect(guest.getByText(/Usa el correo al que enviaron la invitación/)).toBeVisible();
    await guest.getByRole("button", { name: "Crear una cuenta" }).click();
    await guest.getByLabel("Nombre", { exact: true }).fill("Persona Turnos");
    await guest.getByLabel("Correo electrónico", { exact: true }).fill(secondEmail);
    await guest.getByLabel("Contraseña", { exact: true }).fill(password);
    await guest.getByRole("button", { name: "Crear cuenta" }).click();
    await expect(guest.getByRole("heading", { name: "Unirse a un hogar" })).toBeVisible();
    const tokenField = guest.getByLabel("Token de invitación");
    await expect(tokenField).toHaveValue(new URLSearchParams(new URL(url).hash.split("?")[1]).get("token")!);
    await tokenField.fill("codigo-no-valido");
    await guest.getByRole("button", { name: "Aceptar invitación" }).click();
    await expect(guest.getByText(/La invitación ha caducado/)).toBeVisible();
    await tokenField.fill(url);
    await guest.getByRole("button", { name: "Aceptar invitación" }).click();
    await expect(guest.getByRole("heading", { name: homeName })).toBeVisible();
    expect(new URL(guest.url()).hash).toBe("");
  } finally {
    await guest.close();
  }
  await page.reload();
  await page.getByRole("button", { name: "Nueva tarea o rutina" }).click();
  await page.getByRole("button", { name: "Seleccionar una tarea habitual" }).click();
  await page.getByRole("button", { name: "Limpiar la cocina", exact: true }).click();
  await page.getByRole("button", { name: "Repetición · No repetir" }).click();
  await page.getByRole("button", { name: "Cada día", exact: true }).click();
  await page.getByRole("checkbox", { name: "Repartir por turnos", exact: true }).click();
  await page.getByRole("checkbox", { name: "Incluir a Persona Turnos en los turnos", exact: true }).click();
  await page.getByRole("checkbox", { name: "Incluir a Persona E2E en los turnos", exact: true }).click();
  await page.getByRole("button", { name: "Adelantar a Persona E2E", exact: true }).click();
  await page.getByRole("button", { name: "Crear", exact: true }).click();
  await expect(page.getByText(/Turno de Persona E2E/)).toBeVisible();
  await page.getByRole("button", { name: "Completar Limpiar la cocina", exact: true }).click();
  await page.getByRole("button", { name: "Rutinas activas (2)", exact: true }).click();
  await expect(page.getByText("Turno de Persona Turnos", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Configurar turnos de Limpiar la cocina", exact: true }).click();
  await page.getByRole("button", { name: "Adelantar a Persona E2E", exact: true }).click();
  await page.getByRole("button", { name: "Guardar turnos", exact: true }).click();
  await expect(page.getByText("Turnos actualizados.", { exact: true })).toBeVisible();
  await expect(page.getByText("Turno de Persona E2E", { exact: true })).toBeVisible();

  await page.getByRole("tab", { name: "Inventario", exact: true }).click();
  await page.getByRole("button", { name: "Añadir producto", exact: true }).click();
  await page.getByRole("textbox", { name: "Nombre del producto", exact: true }).fill("Harina E2E");
  await page.getByRole("textbox", { name: "Cantidad inicial", exact: true }).fill("1,5");
  await page.getByRole("button", { name: "Crear", exact: true }).click();
  await page.getByRole("button", { name: "Opciones de Harina E2E" }).click();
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
  await page.getByRole("textbox", { name: "Cantidad inicial", exact: true }).fill("1");
  await page.getByRole("textbox", { name: "Stock mínimo", exact: true }).fill("1");
  await page.getByRole("button", { name: "Elegir ubicación de inventario" }).click();
  await page.getByRole("button", { name: "Lavadero", exact: true }).click();
  await page.getByRole("button", { name: "Crear", exact: true }).click();
  await expect(page.getByText("Detergente para ropa", { exact: true })).toBeVisible();
  await expect(page.getByText("Lavadero", { exact: false })).toBeVisible();

  await page.getByRole("tab", { name: "Menú", exact: true }).click();
  await page.getByRole("button", { name: "Añadir plato a Cena", exact: true }).click();
  await page.getByRole("button", { name: "Platos habituales y anteriores" }).click();
  await page.getByRole("button", { name: "Tortilla de patatas", exact: true }).click();
  await expect(page.getByText("400 g Patatas", { exact: false })).toBeVisible();
  await page.getByRole("button", { name: /^Elegir raciones para este plato/ }).click();
  await page.getByRole("button", { name: "4", exact: true }).click();
  await page.getByRole("button", { name: "Guardar", exact: true }).click();
  await expect(page.getByRole("button", { name: "Editar Tortilla de patatas", exact: true })).toBeVisible();
  await page.getByRole("tab", { name: "Semana", exact: true }).click();
  await page.getByRole("button", { name: "Copiar semana", exact: true }).click();
  await page.getByRole("button", { name: "Copiar platos", exact: true }).click();
  await expect(page.getByText("Se copió 1 plato.", { exact: true })).toBeVisible();
  await expect(page.getByText("4 raciones", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Revisar faltantes", exact: true }).click();
  const potatoes = page.getByRole("textbox", { name: /^Cantidad de Patatas, fila/ });
  await expect(potatoes).toHaveValue("800");
  await potatoes.fill("700");
  await page.getByRole("checkbox", { name: /^Incluir Huevos, fila/ }).click();
  await page.getByRole("textbox", { name: "Nombre de la nueva lista" }).fill("Compra del menú E2E");
  await page.getByRole("button", { name: "Guardar nueva lista", exact: true }).click();
  await expect(page.getByRole("button", { name: "Añadir producto a Compra del menú E2E", exact: true })).toBeVisible();
  await expect(page.getByText("700 g", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Marcar Huevos como comprado", exact: true })).toHaveCount(0);
  await page.getByRole("tab", { name: "Menú", exact: true }).click();
  await page.getByRole("tab", { name: "Semana", exact: true }).click();
  await page.getByRole("button", { name: "Semana siguiente", exact: true }).click();
  await page.getByRole("button", { name: "Revisar faltantes", exact: true }).click();
  await expect(potatoes).toHaveValue("100");
  await expect(page.getByText(/«Compra del menú E2E»: 700 g por comprar/)).toBeVisible();
  await page.getByRole("button", { name: "Ingredientes cubiertos (2)", exact: true }).click();
  await expect(page.getByText(/«Compra del menú E2E»: 80 ml por comprar/)).toBeVisible();
  await page.getByRole("button", { name: "Cancelar", exact: true }).click();
  await page.getByRole("tab", { name: "Recetas", exact: true }).click();
  await expect(page.getByRole("button", { name: "Abrir receta Tortilla de patatas" })).toBeVisible();
  await page.getByRole("tab", { name: "Ideas para cocinar", exact: true }).click();
  await page.getByRole("tab", { name: "Veganas", exact: true }).click();
  await expect(page.getByRole("button", { name: "Ver receta base Pollo al horno" })).toHaveCount(0);
  await page.getByRole("button", { name: "Ver receta base Curry de garbanzos y espinacas" }).click();
  await expect(page.getByRole("textbox", { name: "Kcal estimadas por ración" })).toHaveValue("710");
  await expect(page.getByRole("textbox", { name: "Ingrediente 1", exact: true })).toHaveValue("Garbanzos cocidos");
  await page.getByRole("button", { name: "Cerrar receta", exact: true }).click();

  await shortcuts.click();
  await page.getByRole("button", { name: "Abrir compras", exact: true }).click();
  await page.getByRole("button", { name: "Crear lista", exact: true }).click();
  await page.getByRole("button", { name: "Nombres habituales de listas" }).click();
  await page.getByRole("button", { name: "Compra semanal", exact: true }).click();
  await page.getByRole("button", { name: "Crear", exact: true }).click();
  await page.getByRole("button", { name: "Añadir producto a Compra semanal", exact: true }).click();
  await page.getByRole("button", { name: "Catálogo de compras" }).click();
  for (const item of ["Leche", "Detergente para ropa"]) {
    await page.getByRole("textbox", { name: "Buscar en catálogo de compras" }).fill(item);
    await page.getByRole("button", { name: item, exact: true }).click();
    await expect(page.getByRole("button", { name: `${item}, ya añadido`, exact: true })).toBeDisabled();
  }
  await page.getByRole("button", { name: "Cerrar selector de compras", exact: true }).click();
  const repeatList = page.getByRole("button", { name: "Repetir lista Compra semanal", exact: true });
  await expect(repeatList).toBeInViewport({ ratio: 1 });
  await repeatList.click();
  await page.getByRole("button", { name: "Quitar lo que ya tengo (1)", exact: true }).click();
  await page.getByRole("textbox", { name: /^Cantidad de Leche, fila/ }).fill("3");
  await page.getByRole("textbox", { name: "Nombre de la nueva lista" }).fill("Compra ajustada");
  await page.getByRole("button", { name: "Guardar nueva lista", exact: true }).click();
  await expect(page.getByRole("button", { name: "Añadir producto a Compra ajustada", exact: true })).toBeVisible();
  await expect(page.getByText("3 unidad", { exact: true })).toBeVisible();
  await expect(page.getByText("Detergente para ropa", { exact: true })).toHaveCount(0);

  await page.getByRole("button", { name: "Marcar Leche como comprado", exact: true }).click();
  await expect(page.getByText("Nada pendiente de comprar.", { exact: true })).toBeVisible();
  await page.getByRole("tab", { name: "Por recibir", exact: true }).click();
  await expect(page.getByRole("button", { name: "Anotar precio de Leche" })).toBeVisible();
  await page.getByRole("button", { name: "Confirmar entrada en casa" }).click();
  await page.getByRole("tab", { name: "Recibidos", exact: true }).click();
  await expect(page.getByText("Leche", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Ver lista Compra semanal", exact: true }).click();
  await expect(page.getByText("Detergente para ropa", { exact: true })).toBeVisible();

  await page.getByRole("tab", { name: "Inventario", exact: true }).click();
  await expect(page.getByText("Leche", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: /^Preparar reposición/ }).click();
  await expect(page.getByRole("checkbox", { name: /^Incluir Detergente para ropa/ })).toBeVisible();
  await page.getByRole("button", { name: "Guardar nueva lista", exact: true }).click();
  await expect(page.getByRole("button", { name: "Añadir producto a Reponer Detergente para ropa" })).toBeVisible();

  await page.getByRole("button", { name: "Añadir producto a Reponer Detergente para ropa", exact: true }).click();
  await page.getByRole("button", { name: "Catálogo de compras", exact: true }).click();
  await page.getByRole("button", { name: "Bricolaje y herramientas", exact: true }).first().click();
  await page.getByRole("button", { name: "Martillo", exact: true }).click();
  await expect(page.getByRole("button", { name: "Martillo, ya añadido", exact: true })).toBeDisabled();
  await page.getByRole("button", { name: "Cerrar selector de compras", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Bricolaje y herramientas", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Marcar Martillo como comprado", exact: true }).click();
  await expect(page.getByRole("progressbar", { name: "Progreso de Reponer Detergente para ropa" })).toHaveAttribute("aria-valuenow", "1");
  await page.getByRole("button", { name: "Confirmar entrada en casa", exact: true }).click();
  await expect(page.getByText("Compra recibida y añadida al inventario.")).toBeVisible();
  await page.getByRole("tab", { name: "Inventario", exact: true }).click();
  await page.getByRole("button", { name: "Bricolaje y herramientas", exact: true }).click();
  await expect(page.getByText("Martillo", { exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Añadir producto", exact: true }).click();
  await page.getByRole("textbox", { name: "Nombre del producto", exact: true }).fill("Huevos");
  await page.getByRole("textbox", { name: "Cantidad inicial", exact: true }).fill("10");
  await page.getByRole("button", { name: "Crear", exact: true }).click();
  await page.getByRole("tab", { name: "Hoy", exact: true }).click();
  const cook = page.getByRole("button", { name: "Marcar como cocinado: Tortilla de patatas", exact: true });
  await cook.click();
  const eggs = page.getByRole("textbox", { name: /^Cantidad usada de Huevos, fila/ });
  await expect(eggs).toHaveValue("8");
  await page.getByRole("button", { name: "Cancelar", exact: true }).click();
  await cook.click();
  await expect(eggs).toHaveValue("8");
  await eggs.fill("3");
  await page.getByRole("button", { name: "Confirmar consumo", exact: true }).click();
  await expect(page.getByText("Plato cocinado e inventario actualizado.", { exact: true })).toBeVisible();
  await expect(cook).toHaveCount(0);
  await expect(page.getByText("Cocinado", { exact: true })).toBeVisible();
  await page.getByRole("tab", { name: "Inventario", exact: true }).click();
  await page.getByRole("button", { name: "Alimentación", exact: true }).click();
  await expect(page.getByText("7", { exact: true })).toBeVisible();

  await page.getByRole("tab", { name: "Menú", exact: true }).click();
  await page.getByRole("tab", { name: "Recetas", exact: true }).click();
  await page.getByRole("tab", { name: "Con lo que tienes", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Te faltan pocos ingredientes" })).toBeVisible();
  const savedSuggestion = page.getByRole("button", { name: "Ver sugerencia Tortilla de patatas", exact: true });
  const baseSuggestion = page.getByRole("button", { name: "Ver sugerencia Huevos revueltos", exact: true });
  await expect(savedSuggestion).toHaveCount(1);
  await expect(baseSuggestion).toBeVisible();
  await expect(savedSuggestion.getByText(/400 g de Patatas/)).toBeVisible();
  await page.getByRole("tab", { name: "Veganas", exact: true }).click();
  await expect(savedSuggestion).toHaveCount(0);
  await page.getByRole("tab", { name: "Todas", exact: true }).click();
  await baseSuggestion.click();
  await expect(page.getByRole("textbox", { name: "Nombre de la receta", exact: true })).toHaveValue("Huevos revueltos");
  await page.getByRole("button", { name: "Cerrar receta", exact: true }).click();

  await page.getByRole("tab", { name: "Día", exact: true }).click();
  await page.getByRole("button", { name: "Añadir plato a Almuerzo", exact: true }).click();
  await page.getByRole("textbox", { name: "Nombre del plato o comida" }).fill("Fruta E2E");
  await page.getByRole("button", { name: "Guardar", exact: true }).click();
  await expect(page.getByRole("button", { name: "Editar Fruta E2E", exact: true })).toBeVisible();
  await page.getByRole("tab", { name: "Semana", exact: true }).click();
  const templates = page.getByRole("button", { name: "Plantillas", exact: true });
  await templates.click();
  await page.getByRole("button", { name: "Guardar esta semana", exact: true }).click();
  await page.getByRole("textbox", { name: "Nombre de la plantilla" }).fill("Semana habitual E2E");
  await page.getByRole("button", { name: "Guardar plantilla", exact: true }).click();
  const useTemplate = page.getByRole("button", { name: "Usar plantilla Semana habitual E2E", exact: true });
  await useTemplate.click();
  await expect(page.getByRole("button", { name: "Añadir selección", exact: true })).toBeDisabled();
  const day = new Intl.DateTimeFormat("es-ES", { weekday: "long", timeZone: "Europe/Madrid" }).format(new Date());
  const dayChip = page.getByRole("checkbox", { name: day.charAt(0).toUpperCase() + day.slice(1), exact: true });
  await dayChip.click();
  await expect(page.getByRole("checkbox", { name: /^Incluir Tortilla de patatas,/ })).toBeChecked();
  await expect(page.getByRole("checkbox", { name: /^Incluir Fruta E2E,/ })).toBeChecked();
  await page.getByRole("button", { name: "Quitar selección", exact: true }).click();
  await page.getByRole("checkbox", { name: "Almuerzos", exact: true }).click();
  await page.getByRole("button", { name: "Semana de destino siguiente", exact: true }).click();
  await page.getByRole("button", { name: "Semana de destino siguiente", exact: true }).click();
  await page.getByRole("button", { name: "Añadir selección", exact: true }).click();
  await expect(page.getByText("Se añadió 1 plato de la plantilla.", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Editar Fruta E2E", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Editar Tortilla de patatas", exact: true })).toHaveCount(0);
  await templates.click();
  await useTemplate.click();
  await page.getByRole("checkbox", { name: /^Incluir Fruta E2E,/ }).click();
  await page.getByRole("button", { name: "Añadir selección", exact: true }).click();
  await expect(page.getByText("Los platos seleccionados ya estaban en esta semana.", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Editar Fruta E2E", exact: true })).toHaveCount(1);

  await page.getByRole("tab", { name: "Recetas", exact: true }).click();
  await page.getByRole("tab", { name: "Con lo que tienes", exact: true }).click();
  await page.getByRole("button", { name: "Planificar Tortilla de patatas", exact: true }).click();
  await page.getByRole("radio", { name: /^Mañana,/ }).click();
  const snack = page.getByRole("radio", { name: "Merienda", exact: true });
  await snack.click();
  await expect(snack).toBeChecked();
  await page.getByRole("button", { name: "Añadir una ración", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "Raciones para la receta", exact: true })).toHaveValue("3");
  await page.getByRole("button", { name: "Añadir al menú", exact: true }).click();
  await expect(page.getByText("«Tortilla de patatas» se añadió al menú.", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Editar Tortilla de patatas", exact: true })).toBeVisible();
  await expect(page.getByText("3 raciones", { exact: true })).toBeVisible();

  await page.getByRole("tab", { name: "Recetas", exact: true }).click();
  await page.getByRole("button", { name: "Planificar Huevos revueltos", exact: true }).click();
  await expect(page.getByRole("radio", { name: "Desayuno", exact: true })).toBeChecked();
  await page.getByRole("button", { name: "Días siguientes", exact: true }).click();
  await page.getByRole("button", { name: "Añadir al menú", exact: true }).click();
  await expect(page.getByText("«Huevos revueltos» se añadió al menú.", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Editar Huevos revueltos", exact: true })).toBeVisible();

  await page.getByRole("tab", { name: "Inventario", exact: true }).click();
  const runOut = page.getByRole("button", { name: "Se acabó Huevos", exact: true });
  await runOut.click();
  await expect(page.getByText(/El stock pasará de 7 unidad a cero/)).toBeVisible();
  await page.getByRole("button", { name: "Cambiar lista habitual", exact: true }).click();
  await page.getByRole("radio", { name: "Compra ajustada", exact: true }).click();
  const buyQuantity = page.getByRole("textbox", { name: "Cantidad para comprar", exact: true });
  await buyQuantity.fill("2");
  await page.getByRole("button", { name: "Confirmar que se acabó", exact: true }).click();
  await expect(page.getByText("Agotado. Añadido a «Compra ajustada».", { exact: true })).toBeVisible();
  await runOut.click();
  await expect(page.getByText("El producto ya figura como agotado.", { exact: true })).toBeVisible();
  await expect(page.getByText("Ya está por comprar en «Compra ajustada».", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Confirmar que se acabó", exact: true }).click();
  await expect(page.getByText("Agotado. Ya estaba por comprar en «Compra ajustada».", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Abrir Compra ajustada", exact: true }).click();
  await expect(page.getByRole("button", { name: "Marcar Huevos como comprado", exact: true })).toHaveCount(1);
  await expect(page.getByText("2 unidad", { exact: true })).toBeVisible();

  await page.route("**/shopping-lists/receipt-scan", async (route) => {
    expect(route.request().method()).toBe("POST");
    expect(route.request().postData()).toContain("ticket-e2e.png");
    await route.fulfill({ json: {
      merchant: "Supermercado E2E", reportedTotal: 6.90,
      lines: [
        { name: "NARANJ", quantity: 1, unit: "unidad", lineTotal: 6.4, needsReview: true },
        { name: "Línea incorrecta", quantity: 1, unit: "unidad", lineTotal: 0.5 },
      ],
    } });
  });
  await page.getByRole("button", { name: "Escanear ticket", exact: true }).click();
  const photoFixture = await page.screenshot();
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Elegir foto del ticket", exact: true }).click();
  await (await chooser).setFiles({
    name: "ticket-e2e.png", mimeType: "image/png",
    buffer: photoFixture,
  });
  await page.getByRole("button", { name: "Editar producto 1: NARANJ", exact: true }).click();
  await expect(page.getByText("Comprueba la cantidad y el importe.", { exact: true })).toBeVisible();
  await page.getByRole("textbox", { name: "Producto 1", exact: true }).fill("Naranjas de prueba");
  await page.getByRole("textbox", { name: "Cantidad del producto 1", exact: true }).fill("2");
  await page.getByRole("textbox", { name: "Importe del producto 1", exact: true }).fill("4,75");
  await page.getByRole("button", { name: "Editar producto 2: Línea incorrecta", exact: true }).click();
  await page.getByRole("button", { name: "Quitar producto 2", exact: true }).click();
  await page.getByRole("textbox", { name: "Total pagado", exact: true }).fill("4,75");
  await page.getByRole("button", { name: "Confirmar entrada y gasto", exact: true }).click();
  await expect(page.getByText(/Ticket registrado\. Inventario actualizado y gasto de 4,75/)).toBeVisible();
  await expect(page.getByText("Naranjas de prueba", { exact: true })).toBeVisible();
  await expect(page.getByText("Línea incorrecta", { exact: true })).toHaveCount(0);
  const budgetButton = page.getByRole("button", { name: "Abrir presupuesto", exact: true });
  if (!(await budgetButton.isVisible())) await shortcuts.click();
  await budgetButton.click();
  await expect(page.getByText("Ticket · Supermercado E2E", { exact: true })).toBeVisible();
});
