import type { AndroidSymbol, SFSymbol } from "expo-symbols";
import { SymbolView } from "expo-symbols";
import { Pressable, type ViewStyle } from "react-native";

import { tick } from "@/lib/haptics";
import { symbolProps } from "@/lib/symbols";
import { useThemeColors } from "@/lib/theme";
import { cn } from "@/lib/utils";

type Props = {
  symbol: SFSymbol;
  android?: AndroidSymbol;
  label: string;
  onPress: () => void;
  size?: number;
  iconSize?: number;
  className?: string;
  style?: ViewStyle;
};

/** One black round key on the aluminium body. */
export function RemoteKeyButton({ symbol, android, label, onPress, size = 72, iconSize = 26, className, style }: Props) {
  const colors = useThemeColors();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={() => {
        tick();
        onPress();
      }}
      className={cn("items-center justify-center rounded-full bg-background active:bg-secondary", className)}
      style={[{ width: size, height: size }, style]}
    >
      <SymbolView {...symbolProps(symbol, { android })} size={iconSize} tintColor={colors.foreground} />
    </Pressable>
  );
}
