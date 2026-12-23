// The phone's side of the Apple TV link: Wi-Fi sockets, finding televisions on the network, random numbers and the
// safe place for pairing keys. Each is a native part, so each is loaded only where the installed app has it.

import { requireOptionalNativeModule } from "expo";
import { Platform, TurboModuleRegistry } from "react-native";

import { fromBase64, toBase64 } from "./atv/bytes";
import type { Dial } from "./atv/companion";

type SocketApi = {
  open(host: string, port: number, timeoutMs: number): Promise<number>;
  write(id: number, data: string): Promise<void>;
  close(id: number): Promise<void>;
  addListener(event: "onData", listener: (event: { id: number; data: string }) => void): { remove(): void };
  addListener(event: "onClose", listener: (event: { id: number }) => void): { remove(): void };
};
type FoundService = { name: string; addresses: string[]; port: number; txt?: Record<string, string> };
type DiscoveryApi = {
  addEventListener(event: "serviceFound" | "serviceLost", listener: (service: FoundService) => void): { remove(): void };
  startSearch(type: string): Promise<void>;
  stopSearch(type: string): Promise<void>;
};
type CryptoApi = { getRandomBytes(size: number): Uint8Array };
type StoreApi = {
  getItemAsync(key: string): Promise<string | null>;
  setItemAsync(key: string, value: string): Promise<void>;
  deleteItemAsync(key: string): Promise<void>;
};

const native = Platform.OS !== "web";
// The app's own socket part (modules/atv-socket): third-party socket packages are not picked up by this React Native.
const Sockets: SocketApi | null = native ? requireOptionalNativeModule<SocketApi>("AtvSocket") : null;
const Discovery: DiscoveryApi | null =
  native && TurboModuleRegistry?.get("ServiceDiscovery") ? require("@inthepocket/react-native-service-discovery") : null;
const Crypto: CryptoApi | null = native && requireOptionalNativeModule("ExpoCrypto") ? require("expo-crypto") : null;
const Store: StoreApi | null = native && requireOptionalNativeModule("ExpoSecureStore") ? require("expo-secure-store") : null;

export type LinkPart = "sockets" | "crypto" | "store";

/** The native parts the link needs that this install lacks. */
export const missingParts: LinkPart[] = !native
  ? []
  : [...(Sockets ? [] : ["sockets" as const]), ...(Crypto ? [] : ["crypto" as const]), ...(Store ? [] : ["store" as const])];

/** Why the link cannot work here, or undefined when everything it needs is present. */
export const linkBlocker: "preview" | "oldInstall" | undefined = !native ? "preview" : missingParts.length ? "oldInstall" : undefined;

export const canDiscover = Discovery !== null;

export function randomBytes(size: number): Uint8Array {
  if (!Crypto) throw new Error("no random source");
  return Uint8Array.from(Crypto.getRandomBytes(size));
}

type Listener = { data(data: Uint8Array): void; close(): void };
const open = new Map<number, Listener>();
Sockets?.addListener("onData", (event) => open.get(event.id)?.data(fromBase64(event.data)));
Sockets?.addListener("onClose", (event) => {
  const listener = open.get(event.id);
  open.delete(event.id);
  listener?.close();
});

export const dial: Dial = async (host, port, on, timeoutMs) => {
  if (!Sockets) throw new Error("no sockets");
  let id: number;
  try {
    id = await Sockets.open(host, port, timeoutMs);
  } catch {
    throw new Error("unreachable");
  }
  open.set(id, on);
  return {
    write: (data) => {
      Sockets.write(id, toBase64(data)).catch(() => undefined);
    },
    close: () => {
      open.delete(id);
      Sockets.close(id).catch(() => undefined);
    },
  };
};

/** True when something accepts connections on that port. */
export async function portOpen(host: string, port: number): Promise<boolean> {
  try {
    const transport = await dial(host, port, { data: () => undefined, close: () => undefined }, 900);
    transport.close();
    return true;
  } catch {
    return false;
  }
}

export type FoundDevice = { name: string; host: string; port: number };

/** Reports the devices that offer the remote service on this Wi-Fi until the returned function is called. */
export function discover(onChange: (devices: FoundDevice[]) => void): () => void {
  if (!Discovery) return () => undefined;
  const found = new Map<string, FoundDevice>();
  const publish = () => onChange([...found.values()].sort((a, b) => a.name.localeCompare(b.name)));
  const add = Discovery.addEventListener("serviceFound", (service) => {
    const host = service.addresses.find((address) => /^\d+\.\d+\.\d+\.\d+$/.test(address));
    if (!host || !service.port) return;
    found.set(service.name, { name: service.name, host, port: service.port });
    publish();
  });
  const remove = Discovery.addEventListener("serviceLost", (service) => {
    if (found.delete(service.name)) publish();
  });
  Discovery.startSearch("companion-link").catch(() => undefined);
  return () => {
    add.remove();
    remove.remove();
    Discovery.stopSearch("companion-link").catch(() => undefined);
  };
}

const KEY = "appletv_link";

export const linkStore = {
  async load(): Promise<string | null> {
    try {
      return Store ? await Store.getItemAsync(KEY) : null;
    } catch {
      return null;
    }
  },
  async save(value: string): Promise<void> {
    await Store?.setItemAsync(KEY, value);
  },
  async clear(): Promise<void> {
    await Store?.deleteItemAsync(KEY).catch(() => undefined);
  },
};
