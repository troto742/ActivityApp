import type { ReactNode } from "react";
import {
  Pressable,
  Text,
  type PressableProps,
  type StyleProp,
  type TextStyle,
  type ViewStyle,
} from "react-native";

type AccessibleButtonProps = Omit<PressableProps, "children" | "style"> & {
  label: string;
  children?: ReactNode;
  busy?: boolean;
  style?: StyleProp<ViewStyle>;
  textStyle?: StyleProp<TextStyle>;
};

export function AccessibleButton({
  label,
  children,
  busy = false,
  disabled = false,
  style,
  textStyle,
  ...props
}: AccessibleButtonProps) {
  const unavailable = disabled || busy;
  return (
    <Pressable
      {...props}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: unavailable, busy }}
      disabled={unavailable}
      style={[{ minHeight: 44, justifyContent: "center" }, style]}
    >
      {children ?? <Text style={textStyle}>{label}</Text>}
    </Pressable>
  );
}
