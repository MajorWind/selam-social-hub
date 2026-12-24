import { SymbolView } from "expo-symbols";
import { useRouter } from "expo-router";
import { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  TextInput,
  type TextInputInstance,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Button } from "@/components/ui/Button";
import { Text } from "@/components/ui/Text";
import { success } from "@/lib/haptics";
import { canDiscover, discover, type FoundDevice } from "@/lib/net";
import { cleanCode, missingParts, PairingFailed, remoteLink, useRemoteLink } from "@/lib/remote";
import { symbolProps } from "@/lib/symbols";
import { useThemeColors } from "@/lib/theme";

const partNames = { sockets: "ağ bağlantısı", crypto: "şifreleme", store: "anahtar saklama" } as const;

/** What went wrong asking for the code, in words the person can act on. */
function pairingProblem(name: string, error: unknown): string {
  const failure = error instanceof PairingFailed ? error : undefined;
  const reason = failure?.code === undefined ? "" : ` (hata ${failure.code})`;
  switch (failure?.reason) {
    case "silent":
      return `${name} bulundu ama kodu göstermedi. Televizyon açık ve ana ekranda olmalı; bir kez daha dene.`;
    case "locked":
      return `${name} çok fazla deneme yüzünden eşleşmeyi kilitledi${reason}. Apple TV'yi yeniden başlat, sonra tekrar dene.`;
    case "busy":
      return failure.seconds
        ? `${name} yeni eşleşme için ${failure.seconds} saniye beklememizi istiyor${reason}. O kadar bekleyip tekrar dene.`
        : `${name} şu an yeni eşleşme kabul etmiyor${reason}. Bir dakika bekleyip tekrar dene.`;
    default:
      return `${name} yanıt vermedi. Apple TV açık ve telefonla aynı Wi‑Fi'de olmalı.`;
  }
}

const ASKING = "Apple TV'den kod isteniyor. 15 saniye kadar sürebilir, başka yere dokunma.";

const ADDRESS = /^\s*(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})\s*$/;

export default function LinkScreen() {
  const insets = useSafeAreaInsets();
  const colors = useThemeColors();
  const router = useRouter();
  const link = useRemoteLink();
  const [devices, setDevices] = useState<FoundDevice[]>([]);
  const [address, setAddress] = useState("");
  const [target, setTarget] = useState<{ name: string; host: string; port?: number } | undefined>(undefined);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | undefined>(undefined);
  const [note, setNote] = useState(ASKING);
  const waiting = (seconds: number) => setNote(`Apple TV ${seconds} saniye beklememizi istedi. Kod kendiliğinden yeniden istenecek.`);
  const codeField = useRef<TextInputInstance>(null);

  const paired = link.state === "linked" || link.state === "connecting" || link.state === "offline";
  const searching = link.state === "notLinked" && !target;

  useEffect(() => {
    if (!searching) return;
    return discover(setDevices);
  }, [searching]);

  useEffect(() => () => remoteLink.cancelPairing(), []);

  async function choose(device: { name: string; host: string; port?: number }) {
    setProblem(undefined);
    setNote(ASKING);
    setBusy(true);
    try {
      await remoteLink.beginPairing(device, waiting);
      setCode("");
      setTarget(device);
    } catch (error) {
      setProblem(pairingProblem(device.name, error));
    } finally {
      setBusy(false);
    }
  }

  function chooseAddress() {
    const match = ADDRESS.exec(address);
    if (!match || match.slice(1).some((part) => Number(part) > 255)) {
      setProblem("IP adresi 192.168.1.20 gibi dört sayıdan oluşur.");
      return;
    }
    void choose({ name: "Apple TV", host: match.slice(1).map(Number).join(".") });
  }

  async function submit(typed: string) {
    const digits = cleanCode(typed);
    if (!digits || !target || busy) return;
    setProblem(undefined);
    setBusy(true);
    try {
      await remoteLink.finishPairing(digits);
      success();
      router.back();
    } catch (error) {
      setCode("");
      const wrong = error instanceof PairingFailed && error.reason === "wrongCode";
      // The television shows a fresh code after a failed try.
      setNote("Yeni kod isteniyor…");
      const again = await remoteLink.beginPairing(target, waiting).then(
        () => true,
        () => false,
      );
      if (!again) setTarget(undefined);
      setProblem(
        wrong
          ? "Kod uymadı. Televizyonda şimdi görünen yeni kodu yaz."
          : again
            ? "Eşleşme tamamlanamadı. Televizyondaki yeni kodla tekrar dene."
            : "Apple TV ile bağlantı koptu. Baştan dene.",
      );
    } finally {
      setBusy(false);
    }
  }

  let body: React.ReactElement;
  if (link.state === "unavailable") {
    body = (
      <View className="px-margin pt-group">
        <Text className="text-[22px] font-bold leading-[28px] text-foreground">Buradan bağlanılamaz</Text>
        <Text className="mt-item text-[17px] leading-[22px] text-muted-foreground">
          {link.blocker === "preview"
            ? "Bu önizleme evindeki Wi‑Fi'ye erişemez. Apple TV'ye ancak telefonuna kurulan uygulama bağlanır."
            : "Telefona kurulan bu sürümde Apple TV'ye bağlanmak için gereken parçalar yok. Yeni bir kurulum gerekiyor."}
        </Text>
        {missingParts.length > 0 ? (
          <Text selectable className="mt-item text-[15px] leading-[20px] text-muted-foreground">
            {`Eksik parça: ${missingParts.map((part) => partNames[part]).join(", ")}${canDiscover ? "" : ", TV arama"}`}
          </Text>
        ) : null}
      </View>
    );
  } else if (paired) {
    body = (
      <View className="px-margin pt-group">
        <Text className="text-[22px] font-bold leading-[28px] text-foreground">{link.deviceName ?? "Apple TV"}</Text>
        <Text className="mt-item text-[17px] leading-[22px] text-muted-foreground">
          {link.state === "linked"
            ? "Bağlı. Kumanda bu televizyonu yönetiyor."
            : link.state === "connecting"
              ? "Bağlanıyor…"
              : "Eşleşmiş ama şu an ulaşılamıyor. Apple TV açık ve telefonla aynı Wi‑Fi'de olmalı."}
        </Text>
        <View className="mt-group gap-item">
          {link.state === "offline" ? <Button onPress={() => void remoteLink.wake()}>Tekrar dene</Button> : null}
          <Button variant="tinted" onPress={() => void remoteLink.forget()}>
            Eşleşmeyi kaldır
          </Button>
        </View>
      </View>
    );
  } else if (target) {
    body = (
      <View className="px-margin pt-group">
        <Text className="text-[22px] font-bold leading-[28px] text-foreground">Televizyondaki kodu yaz</Text>
        <Text className="mt-item text-[17px] leading-[22px] text-muted-foreground">
          {target.name} ekranında dört haneli bir kod görünüyor.
        </Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Kodu yaz"
          onPress={() => codeField.current?.focus()}
          className="mt-group flex-row justify-center gap-item"
        >
          {[0, 1, 2, 3].map((i) => (
            <View key={i} className="min-h-[64px] w-[56px] items-center justify-center rounded-control bg-card">
              <Text className="text-[28px] font-semibold leading-[34px] text-foreground">{code[i] ?? ""}</Text>
            </View>
          ))}
        </Pressable>
        <TextInput
          ref={codeField}
          autoFocus
          value={code}
          onChangeText={(next) => {
            const digits = next.replace(/\D/g, "").slice(0, 4);
            setCode(digits);
            if (digits.length === 4) void submit(digits);
          }}
          keyboardType="number-pad"
          textContentType="oneTimeCode"
          maxLength={4}
          caretHidden
          accessibilityLabel="Dört haneli kod"
          className="h-[1px] w-[1px] opacity-0"
        />
        {busy ? <ActivityIndicator className="mt-group" color={colors.foreground} /> : null}
        {busy && note !== ASKING ? (
          <Text className="mt-item text-center text-[15px] leading-[20px] text-muted-foreground">{note}</Text>
        ) : null}
        <Button
          variant="ghost"
          className="mt-group"
          onPress={() => {
            remoteLink.cancelPairing();
            setTarget(undefined);
            setProblem(undefined);
          }}
        >
          Başka bir Apple TV seç
        </Button>
      </View>
    );
  } else {
    body = (
      <FlatList
        data={devices}
        keyExtractor={(device) => device.name}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingBottom: insets.bottom + 32 }}
        ListHeaderComponent={
          <View className="px-margin pb-item pt-group">
            <Text className="text-[22px] font-bold leading-[28px] text-foreground">Apple TV'ni seç</Text>
            <Text className="mt-item text-[17px] leading-[22px] text-muted-foreground">
              Apple TV açık ve telefonla aynı Wi‑Fi'de olmalı. Seçince televizyonda bir kod çıkar.
            </Text>
          </View>
        }
        renderItem={({ item }) => (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${item.name} ile eşleş`}
            disabled={busy}
            onPress={() => void choose(item)}
            className="min-h-[56px] flex-row items-center gap-item px-margin active:bg-secondary"
          >
            <SymbolView {...symbolProps("tv")} size={22} tintColor={colors.foreground} />
            <Text className="flex-1 text-[17px] text-foreground">{item.name}</Text>
            <SymbolView {...symbolProps("chevron.right")} size={16} tintColor={colors.mutedForeground} />
          </Pressable>
        )}
        ListEmptyComponent={
          <View className="flex-row items-center gap-item px-margin py-item">
            {canDiscover ? <ActivityIndicator color={colors.mutedForeground} /> : null}
            <Text className="flex-1 text-[15px] leading-[20px] text-muted-foreground">
              {canDiscover ? "Aynı Wi‑Fi'deki cihazlar aranıyor…" : "Otomatik arama bu kurulumda yok. Aşağıya IP adresini yaz."}
            </Text>
          </View>
        }
        ListFooterComponent={
          <View className="px-margin pt-group">
            <Text className="text-[15px] leading-[20px] text-muted-foreground">
              Listede yoksa: Apple TV'de Ayarlar › Ağ bölümündeki IP adresini yaz.
            </Text>
            <View className="mt-item flex-row items-center gap-stack">
              <TextInput
                value={address}
                onChangeText={setAddress}
                placeholder="192.168.1.20"
                placeholderTextColor={colors.mutedForeground}
                keyboardType="decimal-pad"
                autoCorrect={false}
                accessibilityLabel="Apple TV IP adresi"
                onSubmitEditing={chooseAddress}
                className="min-h-[48px] flex-1 rounded-control bg-card px-inset text-[17px] text-foreground"
              />
              <Button disabled={busy} onPress={chooseAddress} className="min-h-[48px]">
                Bağlan
              </Button>
            </View>
            {busy ? (
              <View className="mt-inset flex-row items-center gap-item">
                <ActivityIndicator color={colors.foreground} />
                <Text className="flex-1 text-[15px] leading-[20px] text-foreground">{note}</Text>
              </View>
            ) : null}
          </View>
        }
      />
    );
  }

  return (
    <KeyboardAvoidingView
      style={{ flex: 1 }}
      behavior={Platform.OS === "ios" ? "padding" : "height"}
      className="bg-background"
    >
      {body}
      {problem ? (
        <Text accessibilityRole="alert" className="px-margin pt-inset text-[15px] leading-[20px] text-destructive">
          {problem}
        </Text>
      ) : null}
    </KeyboardAvoidingView>
  );
}
