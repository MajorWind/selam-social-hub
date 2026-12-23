import { LinearGradient } from "expo-linear-gradient";
import { requireOptionalNativeModule } from "expo";
import type { AndroidSymbol } from "expo-symbols";
import { SymbolView } from "expo-symbols";
import { useState } from "react";
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  TextInput,
  useWindowDimensions,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Clickpad } from "@/components/remote/Clickpad";
import { RemoteKeyButton } from "@/components/remote/RemoteKeyButton";
import { Text } from "@/components/ui/Text";
import { useToast, useToastClearance } from "@/components/ui/Toast";
import { tick } from "@/lib/haptics";
import { keyLabels, type RemoteKey, remoteLink } from "@/lib/remote";
import { symbolProps } from "@/lib/symbols";
import { remoteMaterial, useThemeColors } from "@/lib/theme";

// The clipboard is a native part: on a phone whose app was installed before it was added, it is missing.
const clipboardReady = Platform.OS === "web" || requireOptionalNativeModule("ExpoClipboard") != null;

const PAD = 16;
const GAP = 16;

export default function RemoteScreen() {
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const colors = useThemeColors();
  const toast = useToast();
  useToastClearance(56);
  const [lastKey, setLastKey] = useState<RemoteKey | undefined>(undefined);
  const [text, setText] = useState("");

  const bodyWidth = Math.min(width - 88, 300);
  const padSize = bodyWidth - PAD * 2;
  const keySize = Math.min(Math.floor((padSize - GAP) / 2), 96);
  const linked = remoteLink.state === "linked";

  function press(key: RemoteKey) {
    setLastKey(key);
    remoteLink.sendKey(key);
  }

  async function paste() {
    tick();
    if (!clipboardReady) {
      toast.show({ message: "Yapıştırma bu kurulumda yok, uygulamayı güncelle" });
      return;
    }
    try {
      const Clipboard = require("expo-clipboard") as typeof import("expo-clipboard");
      const copied = await Clipboard.getStringAsync();
      if (copied) setText((current) => current + copied);
      else toast.show({ message: "Panoda yazı yok" });
    } catch {
      toast.show({ message: "Pano okunamadı" });
    }
  }

  function sendText() {
    tick();
    if (!remoteLink.sendText(text)) {
      toast.show({ message: "Apple TV bağlı değil, yazı gönderilmedi" });
      return;
    }
    setText("");
  }

  return (
    <KeyboardAvoidingView
      style={{ flex: 1 }}
      behavior={Platform.OS === "ios" ? "padding" : "height"}
      className="bg-background"
    >
      <ScrollView
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingTop: insets.top + 12, paddingBottom: 16, alignItems: "center" }}
      >
        <View className="w-full flex-row items-start px-margin pb-group">
          <View className="flex-1">
            <View className="flex-row items-center gap-stack">
              <View
                className="h-[8px] w-[8px] rounded-full"
                style={{ backgroundColor: linked ? remoteMaterial.lampOn : remoteMaterial.lampOff }}
              />
              <Text className="flex-1 text-[17px] font-semibold text-foreground">
                {linked ? (remoteLink.deviceName ?? "Apple TV") : "Apple TV bağlı değil"}
              </Text>
            </View>
            {linked ? null : (
              <Text className="mt-inline text-[13px] leading-[18px] text-muted-foreground">
                Örnek mod: tuşlar henüz televizyona gitmiyor
              </Text>
            )}
          </View>
          <View className="items-end pl-inset">
            <Text className="text-[13px] leading-[18px] text-muted-foreground">Son tuş</Text>
            <Text className="text-[17px] font-semibold text-foreground">{lastKey ? keyLabels[lastKey] : "—"}</Text>
          </View>
        </View>

        <LinearGradient
          colors={remoteMaterial.aluminium}
          style={{
            width: bodyWidth,
            borderRadius: 52,
            padding: PAD,
            paddingBottom: 72,
            borderWidth: 1,
            borderColor: remoteMaterial.rim,
          }}
        >
          <View className="flex-row justify-end pb-item pr-stack">
            <RemoteKeyButton symbol="power" label={keyLabels.power} size={44} iconSize={20} onPress={() => press("power")} />
          </View>

          <Clickpad size={padSize} onKey={press} />

          <View className="flex-row justify-between" style={{ marginTop: GAP + 8 }}>
            <View style={{ gap: GAP }}>
              <RemoteKeyButton symbol="chevron.left" label={keyLabels.back} size={keySize} onPress={() => press("back")} />
              <RemoteKeyButton
                symbol="playpause.fill"
                android={"play_pause" as AndroidSymbol}
                label={keyLabels.playPause}
                size={keySize}
                onPress={() => press("playPause")}
              />
              <RemoteKeyButton
                symbol="speaker.slash.fill"
                label={keyLabels.mute}
                size={keySize}
                onPress={() => press("mute")}
              />
            </View>
            <View style={{ gap: GAP }}>
              <RemoteKeyButton symbol="tv" label={keyLabels.tv} size={keySize} onPress={() => press("tv")} />
              <View
                className="justify-between bg-background"
                style={{ width: keySize, height: keySize * 2 + GAP, borderRadius: keySize / 2 }}
              >
                <RemoteKeyButton symbol="plus" label={keyLabels.volumeUp} size={keySize} onPress={() => press("volumeUp")} />
                <RemoteKeyButton
                  symbol="minus"
                  label={keyLabels.volumeDown}
                  size={keySize}
                  onPress={() => press("volumeDown")}
                />
              </View>
            </View>
          </View>
        </LinearGradient>
      </ScrollView>

      <View
        className="flex-row items-center gap-stack px-inset pt-stack"
        style={{ paddingBottom: insets.bottom + 8 }}
      >
        <View className="min-h-[48px] flex-1 flex-row items-center rounded-full bg-card pl-inset">
          <SymbolView {...symbolProps("keyboard")} size={20} tintColor={colors.mutedForeground} />
          <TextInput
            value={text}
            onChangeText={setText}
            placeholder="Apple TV'ye yazı yaz"
            placeholderTextColor={colors.mutedForeground}
            accessibilityLabel="Apple TV'ye gönderilecek yazı"
            autoCapitalize="none"
            autoCorrect={false}
            returnKeyType="send"
            onSubmitEditing={sendText}
            className="min-h-[48px] flex-1 px-item text-[17px] text-foreground"
          />
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Panodaki yazıyı yapıştır"
          onPress={paste}
          className="h-[48px] w-[48px] items-center justify-center rounded-full bg-card active:bg-secondary"
        >
          <SymbolView
            {...symbolProps("doc.on.clipboard", { android: "content_paste" as AndroidSymbol })}
            size={22}
            tintColor={colors.foreground}
          />
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Yazıyı gönder"
          disabled={text.length === 0}
          onPress={sendText}
          className={
            text.length === 0
              ? "h-[48px] w-[48px] items-center justify-center rounded-full bg-secondary"
              : "h-[48px] w-[48px] items-center justify-center rounded-full bg-primary active:opacity-80"
          }
        >
          <SymbolView
            {...symbolProps("arrow.up")}
            size={22}
            tintColor={text.length === 0 ? colors.mutedForeground : colors.primaryForeground}
          />
        </Pressable>
      </View>
    </KeyboardAvoidingView>
  );
}
