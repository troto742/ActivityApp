import { confirmDestructiveAction } from "../confirmation";

describe("confirmDestructiveAction", () => {
  test("ejecuta la acción confirmada en web", () => {
    const onConfirm = jest.fn();
    const confirmWeb = jest.fn(() => true);

    confirmDestructiveAction("Eliminar", "¿Continuar?", "Borrar", onConfirm, {
      platform: "web",
      confirmWeb,
      alertNative: jest.fn(),
    });

    expect(confirmWeb).toHaveBeenCalledWith("Eliminar\n\n¿Continuar?");
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  test("no ejecuta la acción cancelada en web", () => {
    const onConfirm = jest.fn();

    confirmDestructiveAction("Eliminar", "¿Continuar?", "Borrar", onConfirm, {
      platform: "web",
      confirmWeb: () => false,
      alertNative: jest.fn(),
    });

    expect(onConfirm).not.toHaveBeenCalled();
  });

  test("mantiene el diálogo nativo en Android e iOS", () => {
    const onConfirm = jest.fn();
    const alertNative = jest.fn();

    confirmDestructiveAction("Eliminar", "¿Continuar?", "Borrar", onConfirm, {
      platform: "android",
      confirmWeb: jest.fn(),
      alertNative,
    });

    expect(alertNative).toHaveBeenCalledWith(
      "Eliminar",
      "¿Continuar?",
      expect.arrayContaining([
        expect.objectContaining({ text: "Cancelar" }),
        expect.objectContaining({ text: "Borrar", onPress: onConfirm }),
      ]),
    );
  });
});
