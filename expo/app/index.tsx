import { LinearGradient } from "expo-linear-gradient";
import { requireOptionalNativeModule } from "expo";
import type { AndroidSymbol } from "expo-symbols";
import { SymbolView } from "expo-symbols";
import { useRouter } from "expo-router";
import { useEffect, useState } from "react";
import {
  AppState,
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
import { keyLabels, type LinkSnapshot, type RemoteKey, remoteLink, useRemoteLink } from "@/lib/remote";
import { symbolProps } from "@/lib/symbols";
import { remoteMaterial, useThemeColors } from "@/lib/theme";

// The clipboard is a native part: on a phone whose app was installed before it was added, it is missing.
const clipboardReady = Platform.OS === "web" || requireOptionalNativeModule("ExpoClipboard") != null;

const PAD = 16;

function statusLines(link: LinkSnapshot): { title: string; detail?: string } {
  switch (link.state) {
    case "linked":
      return { title: link.deviceName ?? "Apple TV" };
    case "connecting":
      return { title: link.deviceName ?? "Apple TV", detail: "Bağlanıyor…" };
    case "offline":
      return { title: link.deviceName ?? "Apple TV", detail: "Ulaşılamıyor. Aynı Wi‑Fi'de mi? Dokun" };
    case "unavailable":
      return {
        title: "Apple TV bağlı değil",
        detail:
          link.blocker === "preview"
            ? "Bu önizleme televizyona bağlanamaz; telefona kurulan uygulama bağlanır"
            : "Bağlantı için uygulamanın yeniden kurulması gerekiyor",
      };
    default:
      return { title: "Apple TV bağlı değil", detail: "Bağlamak için dokun" };
  }
}
const GAP = 16;
const BODY_BOTTOM = 20;
const POWER_ROW = 56;

/** The widest remote whose whole body fits the height left between the status line and the text bar. */
function fitRemote(width: number, room: number): { bodyWidth: number; keySize: number } {
  const widest = Math.min(width - 32, 360);
  for (let bodyWidth = widest; bodyWidth > 240; bodyWidth -= 4) {
    const padSize = bodyWidth - PAD * 2;
    const keySize = Math.min(Math.floor((padSize - GAP) / 2), 84);
    const bodyHeight = PAD + POWER_ROW + padSize + GAP + 8 + keySize * 3 + GAP * 2 + BODY_BOTTOM;
    if (bodyHeight <= room) return { bodyWidth, keySize };
  }
  return { bodyWidth: 240, keySize: 64 };
}

export default function RemoteScreen() {
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const colors = useThemeColors();
  const toast = useToast();
  useToastClearance(56);
  const [lastKey, setLastKey] = useState<RemoteKey | undefined>(undefined);
  const [text, setText] = useState("");

  // Status line above (about 84) and the text bar below (about 64) stay on screen; the remote takes the rest.
  const { bodyWidth, keySize } = fitRemote(width, height - insets.top - insets.bottom - 12 - 84 - 16 - 64);
  const padSize = bodyWidth - PAD * 2;
  const router = useRouter();
  const link = useRemoteLink();
  const linked = link.state === "linked";
  const status = statusLines(link);

  // Connect on launch and whenever the app comes back to the front: the television drops idle phones.
  useEffect(() => {
    void remoteLink.wake();
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") void remoteLink.wake();
    });
    return () => subscription.remove();
  }, []);

  function press(key: RemoteKey) {
    setLastKey(key);
    remoteLink.sendKey(key).then((result) => {
      if (result === "unsupported") toast.show({ message: "Televizyonun sesi Apple TV üzerinden ayarlanamıyor" });
      else if (result === "failed") toast.show({ message: `${keyLabels[key]} gönderilemedi` });
    });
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

  async function sendText() {
    tick();
    const result = await remoteLink.sendText(text);
    if (result === "sent") setText("");
    else if (result === "noField") toast.show({ message: "Televizyonda önce bir yazı alanı seç" });
    else if (result === "notLinked") toast.show({ message: "Apple TV bağlı değil, yazı gönderilmedi" });
    else toast.show({ message: "Yazı gönderilemedi" });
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
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${status.title}. ${status.detail ?? "Bağlı"}. Bağlantı ayarları`}
            onPress={() => router.push("/baglan")}
            className="min-h-[44px] flex-1 active:opacity-70"
          >
            <View className="flex-row items-center gap-stack">
              <View
                className="h-[8px] w-[8px] rounded-full"
                style={{ backgroundColor: linked ? remoteMaterial.lampOn : remoteMaterial.lampOff }}
              />
              <Text numberOfLines={1} className="shrink text-[17px] font-semibold text-foreground">
                {status.title}
              </Text>
              <SymbolView {...symbolProps("chevron.right")} size={16} tintColor={colors.mutedForeground} />
            </View>
            {status.detail ? (
              <Text className="mt-inline text-[13px] leading-[18px] text-muted-foreground">{status.detail}</Text>
            ) : null}
          </Pressable>
          <View className="items-end pl-inset">
            <Text className="text-[13px] leading-[18px] text-muted-foreground">Son tuş</Text>
            <Text className="text-[17px] font-semibold text-foreground">{lastKey ? keyLabels[lastKey] : "—"}</Text>
          </View>
        </View>

        <LinearGradient
          testID="remote-body"
          colors={remoteMaterial.aluminium}
          style={{
            width: bodyWidth,
            borderRadius: 52,
            padding: PAD,
            paddingBottom: BODY_BOTTOM,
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
                className="justify-between bg-glass"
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
