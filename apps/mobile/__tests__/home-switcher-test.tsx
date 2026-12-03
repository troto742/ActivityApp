import { fireEvent, render } from "@testing-library/react-native";
import { HomeSwitcher } from "../HomeSwitcher";

describe("HomeSwitcher", () => {
  test("announces the active home and changes context", async () => {
    const onSelect = jest.fn();
    const screen = await render(
      <HomeSwitcher
        homes={[
          { id: "north", name: "Casa Norte", role: "Admin" },
          { id: "south", name: "Casa Sur", role: "Member" },
        ]}
        activeHomeId="north"
        onSelect={onSelect}
        onCreate={jest.fn()}
      />,
    );

    expect(screen.getByRole("radio", { name: "Cambiar a Casa Norte" }).props.accessibilityState).toEqual({
      selected: true,
    });
    fireEvent.press(
      screen.getByRole("radio", { name: "Cambiar a Casa Sur" }),
    );
    expect(onSelect).toHaveBeenCalledWith("south");
  });

  test("exposes creation as an accessible action", async () => {
    const onCreate = jest.fn();
    const screen = await render(
      <HomeSwitcher
        homes={[{ id: "home", name: "Casa", role: "Admin" }]}
        activeHomeId="home"
        onSelect={jest.fn()}
        onCreate={onCreate}
      />,
    );

    fireEvent.press(screen.getByRole("button", { name: "Crear otro hogar" }));
    expect(onCreate).toHaveBeenCalledTimes(1);
  });
});
