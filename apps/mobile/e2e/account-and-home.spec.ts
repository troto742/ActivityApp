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

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole("heading", { name: homeName })).toBeVisible();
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
});
