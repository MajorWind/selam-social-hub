// The phone's side of the Apple TV link: Wi-Fi sockets, finding televisions on the network, random numbers and the
// safe place for pairing keys. Each is a native part, so each is loaded only where the installed app has it.

import { requireOptionalNativeModule } from "expo";
import { NativeModules, Platform, TurboModuleRegistry } from "react-native";

import type { Dial } from "./atv/companion";

type TcpSocket = {
  on(event: "data", listener: (data: Uint8Array | string) => void): void;
  on(event: "error" | "close" | "timeout", listener: () => void): void;
  write(data: Uint8Array): void;
  destroy(): void;
  setNoDelay(on: boolean): void;
};
type TcpApi = { createConnection(options: { host: string; port: number }, onConnect: () => void): TcpSocket };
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
// The socket part registers the older way, so it is looked up both ways.
const hasSockets = native && Boolean(TurboModuleRegistry?.get("TcpSockets") ?? NativeModules?.TcpSockets);
const Tcp: TcpApi | null = hasSockets ? require("react-native-tcp-socket").default : null;
const Discovery: DiscoveryApi | null =
  native && TurboModuleRegistry?.get("ServiceDiscovery") ? require("@inthepocket/react-native-service-discovery") : null;
const Crypto: CryptoApi | null = native && requireOptionalNativeModule("ExpoCrypto") ? require("expo-crypto") : null;
const Store: StoreApi | null = native && requireOptionalNativeModule("ExpoSecureStore") ? require("expo-secure-store") : null;

export type LinkPart = "sockets" | "crypto" | "store";

/** The native parts the link needs that this install lacks. */
export const missingParts: LinkPart[] = !native
  ? []
  : [...(Tcp ? [] : ["sockets" as const]), ...(Crypto ? [] : ["crypto" as const]), ...(Store ? [] : ["store" as const])];

/** Why the link cannot work here, or undefined when everything it needs is present. */
export const linkBlocker: "preview" | "oldInstall" | undefined = !native ? "preview" : missingParts.length ? "oldInstall" : undefined;

export const canDiscover = Discovery !== null;

export function randomBytes(size: number): Uint8Array {
  if (!Crypto) throw new Error("no random source");
  return Uint8Array.from(Crypto.getRandomBytes(size));
}

export const dial: Dial = (host, port, on, timeoutMs) =>
  new Promise((resolve, reject) => {
    if (!Tcp) {
      reject(new Error("no sockets"));
      return;
    }
    let settled = false;
    let socket: TcpSocket | undefined;
    const fail = () => {
      if (settled) {
        on.close();
        return;
      }
      settled = true;
      clearTimeout(timer);
      socket?.destroy();
      reject(new Error("unreachable"));
    };
    const timer = setTimeout(fail, timeoutMs);
    try {
      socket = Tcp.createConnection({ host, port }, () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        const open = socket as TcpSocket;
        open.setNoDelay(true);
        resolve({ write: (data) => open.write(data), close: () => open.destroy() });
      });
      socket.on("data", (data) => {
        if (typeof data !== "string") on.data(Uint8Array.from(data));
      });
      socket.on("error", fail);
      socket.on("close", fail);
    } catch {
      fail();
    }
  });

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
