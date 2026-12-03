import { fireEvent, render } from "@testing-library/react-native";
import { AccessibleButton } from "../AccessibleButton";

describe("AccessibleButton", () => {
  test("exposes its role and accessible name", async () => {
    const onPress = jest.fn();
    const screen = await render(
      <AccessibleButton label="Guardar cambios" onPress={onPress} />,
    );

    fireEvent.press(screen.getByRole("button", { name: "Guardar cambios" }));

    expect(onPress).toHaveBeenCalledTimes(1);
  });

  test("announces and enforces the disabled state while busy", async () => {
    const onPress = jest.fn();
    const screen = await render(
      <AccessibleButton label="Guardando" busy onPress={onPress} />,
    );
    const button = screen.getByRole("button", { name: "Guardando" });

    expect(button.props.accessibilityState).toEqual({
      disabled: true,
      busy: true,
    });
    fireEvent.press(button);
    expect(onPress).not.toHaveBeenCalled();
  });
});
