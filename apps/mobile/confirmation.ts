import { Alert, Platform } from "react-native";

type ConfirmationEnvironment = {
  platform: string;
  confirmWeb: (message: string) => boolean;
  alertNative: typeof Alert.alert;
};

const defaultEnvironment: ConfirmationEnvironment = {
  platform: Platform.OS,
  confirmWeb: (message) =>
    typeof globalThis.confirm === "function" && globalThis.confirm(message),
  alertNative: Alert.alert,
};

export function confirmDestructiveAction(
  title: string,
  message: string,
  confirmLabel: string,
  onConfirm: () => void,
  environment: ConfirmationEnvironment = defaultEnvironment,
) {
  if (environment.platform === "web") {
    if (environment.confirmWeb(`${title}\n\n${message}`)) onConfirm();
    return;
  }

  environment.alertNative(title, message, [
    { text: "Cancelar", style: "cancel" },
    { text: confirmLabel, style: "destructive", onPress: onConfirm },
  ]);
}
