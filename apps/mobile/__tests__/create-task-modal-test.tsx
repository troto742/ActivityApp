import { fireEvent, render, userEvent } from "@testing-library/react-native";
import { useState } from "react";
import { TaskCreationFields } from "../TaskCreationFields";

function TaskModalHarness({
  onTitle,
  onTime,
}: {
  onTitle: (value: string) => void;
  onTime: (value: string) => void;
}) {
  const [title, setTitle] = useState("");
  const [time, setTime] = useState("18:00");
  const [taskSuggestion, setTaskSuggestion] = useState("");
  return (
    <TaskCreationFields
      title={title}
      time={time}
      taskSuggestion={taskSuggestion}
      onTitle={(value) => {
        setTitle(value);
        onTitle(value);
      }}
      onTime={(value) => {
        setTime(value);
        onTime(value);
      }}
      onTaskSuggestion={setTaskSuggestion}
    />
  );
}

describe("CreateResourceModal para tareas", () => {
  test("permite elegir una tarea habitual y editar la hora", async () => {
    const onTitle = jest.fn();
    const onTime = jest.fn();
    const user = userEvent.setup();
    const screen = await render(
      <TaskModalHarness onTitle={onTitle} onTime={onTime} />,
    );

    await user.press(
      screen.getByRole("button", {
        name: "Seleccionar una tarea habitual",
      }),
    );
    await user.press(
      screen.getByRole("button", { name: "Poner la lavadora" }),
    );
    expect(onTitle).toHaveBeenLastCalledWith("Poner la lavadora");

    fireEvent.changeText(screen.getByLabelText("Hora de la tarea"), "19:30");
    expect(onTime).toHaveBeenLastCalledWith("19:30");
  });

  test("ofrece texto libre cuando ninguna sugerencia encaja", async () => {
    const onTitle = jest.fn();
    const user = userEvent.setup();
    const screen = await render(
      <TaskModalHarness
        onTitle={onTitle}
        onTime={jest.fn()}
      />,
    );

    await user.press(
      screen.getByRole("button", {
        name: "Seleccionar una tarea habitual",
      }),
    );
    await user.press(screen.getByRole("button", { name: "Otra tarea…" }));
    fireEvent.changeText(
      screen.getByLabelText("Nombre de otra tarea"),
      "Limpiar el trastero",
    );
    expect(onTitle).toHaveBeenLastCalledWith("Limpiar el trastero");
  });
});
