// Everything the remote can send, and the one place the app talks to the Apple TV.

import { useSyncExternalStore } from "react";

import { fromHex, toHex, utf8 } from "./atv/bytes";
import { CompanionSession, type Credentials, Hid, PairingError } from "./atv/companion";
import { candidatePorts, pauseSeconds, type RemoteKey } from "./remote-keys";
import { canDiscover, dial, discover, type FoundDevice, linkBlocker, linkStore, portOpen, randomBytes } from "./net";

export { canDiscover, missingParts } from "./net";

export * from "./remote-keys";

export type LinkState = "unavailable" | "notLinked" | "connecting" | "linked" | "offline";
export type LinkSnapshot = { state: LinkState; deviceName?: string; blocker?: "preview" | "oldInstall" };
export type SendResult = "sent" | "notLinked" | "unsupported" | "noField" | "failed";
export type PairingFailure = "unreachable" | "silent" | "busy" | "locked" | "wrongCode" | "failed";

/** Thrown by the pairing steps with the reason the person can act on. */
export class PairingFailed extends Error {
  constructor(
    readonly reason: PairingFailure,
    /** The television's own reason number and the seconds it asked for, when it gave them. */
    readonly code?: number,
    readonly seconds?: number,
  ) {
    super(reason);
  }
}

type Saved = { name: string; host: string; port: number; phoneId: string; ltpk: string; ltsk: string; atvId: string; clientId: string };

const PHONE_NAME = "AppleTV Remote";
// How long the television gets to bring up its code before the request counts as unanswered.
const PIN_WAIT = 12000;
const hidFor: Partial<Record<RemoteKey, number>> = {
  up: Hid.up,
  down: Hid.down,
  left: Hid.left,
  right: Hid.right,
  select: Hid.select,
  back: Hid.menu,
  tv: Hid.home,
  playPause: Hid.playPause,
  volumeUp: Hid.volumeUp,
  volumeDown: Hid.volumeDown,
};

const AIRPLAY_PORT = 7000;
const PIN_PROMPT = [
  "POST /pair-pin-start HTTP/1.1",
  "User-Agent: AirPlay/320.20",
  "Connection: keep-alive",
  "X-Apple-HKP: 3",
  "Content-Type: application/octet-stream",
  "Content-Length: 0",
  "",
  "",
].join("\r\n");

/**
 * Asks the television, over its screen-sharing service, to bring up its code screen. Some Apple TVs stay silent to
 * a remote pairing request until this has happened once. Returns the function that ends the request.
 */
async function promptForCode(host: string): Promise<() => void> {
  try {
    let answered: () => void = () => undefined;
    const answer = new Promise<void>((resolve) => (answered = resolve));
    const transport = await dial(host, AIRPLAY_PORT, { data: () => answered(), close: () => answered() }, 2000);
    transport.write(utf8(PIN_PROMPT));
    await Promise.race([answer, new Promise<void>((resolve) => setTimeout(() => resolve(), 1500))]);
    return () => transport.close();
  } catch {
    return () => undefined;
  }
}

let snapshot: LinkSnapshot = linkBlocker ? { state: "unavailable", blocker: linkBlocker } : { state: "notLinked" };
const listeners = new Set<() => void>();
let saved: Saved | undefined;
let session: CompanionSession | undefined;
let pairing: { session: CompanionSession; device: FoundDevice } | undefined;
let connectRun = 0;
let pairRun = 0;
let loaded: Promise<void> | undefined;
let queue: Promise<unknown> = Promise.resolve();

function publish(next: LinkSnapshot) {
  snapshot = next;
  for (const listener of listeners) listener();
}

function credentialsOf(s: Saved): Credentials {
  return { ltpk: fromHex(s.ltpk), ltsk: fromHex(s.ltsk), atvId: fromHex(s.atvId), clientId: fromHex(s.clientId) };
}

/** Finds the saved television again when its address or port changed since last time. */
function lookUp(name: string, waitMs: number): Promise<FoundDevice | undefined> {
  if (!canDiscover) return Promise.resolve(undefined);
  return new Promise((resolve) => {
    const done = (device?: FoundDevice) => {
      clearTimeout(timer);
      stop();
      resolve(device);
    };
    const stop = discover((devices) => {
      const match = devices.find((device) => device.name === name);
      if (match) done(match);
    });
    const timer = setTimeout(() => done(undefined), waitMs);
  });
}

async function openSession(host: string, port: number, target: Saved): Promise<CompanionSession> {
  const next = new CompanionSession(dial, randomBytes);
  await next.open(host, port, 2500);
  try {
    await next.start(credentialsOf(target), { name: PHONE_NAME, id: target.phoneId });
    return next;
  } catch (error) {
    next.close();
    throw error;
  }
}

async function connect(): Promise<void> {
  const target = saved;
  if (!target || snapshot.state === "unavailable") return;
  const run = ++connectRun;
  session?.close();
  session = undefined;
  publish({ state: "connecting", deviceName: target.name });

  const attempt = async (host: string, port: number): Promise<CompanionSession | undefined> => {
    try {
      return await openSession(host, port, target);
    } catch (error) {
      // "Wait" and "busy" pass; any other refusal means the television no longer knows this phone.
      if (error instanceof PairingError && pauseSeconds(error.retryAfter, error.code) === undefined) throw error;
      return undefined;
    }
  };

  try {
    let next = await attempt(target.host, target.port);
    if (!next && run === connectRun) {
      const found = await lookUp(target.name, 4000);
      if (found && run === connectRun) next = await attempt(found.host, found.port);
      if (next && found) saved = { ...target, host: found.host, port: found.port };
    }
    if (!next && run === connectRun) {
      for (const port of candidatePorts(target.port).slice(1)) {
        if (run !== connectRun) break;
        if (!(await portOpen(target.host, port))) continue;
        next = await attempt(target.host, port);
        if (next) {
          saved = { ...target, port };
          break;
        }
      }
    }
    if (run !== connectRun) {
      next?.close();
      return;
    }
    if (!next) {
      publish({ state: "offline", deviceName: target.name });
      return;
    }
    if (saved && saved !== target) await linkStore.save(JSON.stringify(saved)).catch(() => undefined);
    session = next;
    next.onClose = () => {
      if (session !== next) return;
      session = undefined;
      publish({ state: "offline", deviceName: target.name });
      setTimeout(() => {
        if (!session && saved && snapshot.state === "offline") void connect();
      }, 1500);
    };
    publish({ state: "linked", deviceName: target.name });
  } catch {
    // The television no longer accepts these keys (it was reset, or the phone was removed from it): pair again.
    if (run !== connectRun) return;
    saved = undefined;
    await linkStore.clear();
    publish({ state: "notLinked" });
  }
}

function enqueue<T>(work: (active: CompanionSession) => Promise<T>, fallback: T, missing: T): Promise<T> {
  const result = queue.then(async () => {
    const active = session;
    if (!active?.connected) return missing;
    try {
      return await work(active);
    } catch {
      return fallback;
    }
  });
  queue = result;
  return result;
}

/**
 * The link to the Apple TV. Screens send everything through here and read its state with `useRemoteLink`;
 * a send that did not go out says so, and the screen shows that instead of pretending.
 */
export const remoteLink = {
  getSnapshot: (): LinkSnapshot => snapshot,
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },

  /** Reads the saved pairing once and connects; safe to call on every launch and every return to the app. */
  wake(): Promise<void> {
    if (snapshot.state === "unavailable") return Promise.resolve();
    loaded ??= linkStore.load().then((raw) => {
      try {
        saved = raw ? (JSON.parse(raw) as Saved) : undefined;
      } catch {
        saved = undefined;
      }
    });
    return loaded.then(() => {
      if (saved && !session?.connected && snapshot.state !== "connecting") return connect();
    });
  },

  sendKey(key: RemoteKey): Promise<SendResult> {
    if (!session?.connected) {
      void remoteLink.wake();
      return Promise.resolve("notLinked");
    }
    return enqueue<SendResult>(
      async (active) => {
        if (key === "power") await active.togglePower();
        else if (key === "mute") return (await active.toggleMute()) ? "sent" : "unsupported";
        else await active.press(hidFor[key] as number);
        // The press is sent either way; when the television keeps its volume to itself, say so.
        if ((key === "volumeUp" || key === "volumeDown") && active.volumeControl === false) return "unsupported";
        return "sent";
      },
      "failed",
      "notLinked",
    );
  },

  sendText(text: string): Promise<SendResult> {
    return enqueue<SendResult>(async (active) => ((await active.typeText(text)) ? "sent" : "noField"), "failed", "notLinked");
  },

  /**
   * Asks the television to show its code. Without a port, the usual ones are tried in turn. When the television
   * asks for a pause first, `onWait` hears how many seconds and the request goes out again by itself.
   */
  async beginPairing(device: { name: string; host: string; port?: number }, onWait?: (seconds: number) => void): Promise<void> {
    if (snapshot.state === "unavailable") throw new PairingFailed("failed");
    pairing?.session.close();
    pairing = undefined;
    const run = ++pairRun;
    type Answer = "shown" | "closed" | "quiet" | PairingError;
    // One connection per request, held open for the whole wait: a request dropped half-way makes the television
    // refuse the next ones for a while.
    const ask = async (port: number, waitMs: number): Promise<Answer> => {
      const next = new CompanionSession(dial, randomBytes);
      try {
        await next.open(device.host, port, 2500);
      } catch {
        return "closed";
      }
      try {
        await next.pairStart(waitMs);
      } catch (error) {
        next.close();
        if (run !== pairRun) throw new PairingFailed("failed");
        return error instanceof PairingError ? error : "quiet";
      }
      if (run !== pairRun) {
        next.close();
        throw new PairingFailed("failed");
      }
      pairing = { session: next, device: { name: device.name, host: device.host, port } };
      return "shown";
    };

    let ports = device.port ? [device.port] : [];
    let answer: Answer = device.port ? await ask(device.port, PIN_WAIT) : "closed";
    if (answer === "closed") {
      // No port known, or the known one is closed: look through the usual ones.
      ports = [];
      for (const port of candidatePorts()) {
        if (port === device.port || !(await portOpen(device.host, port))) continue;
        const heard = await ask(port, 2500);
        if (heard === "closed") continue;
        ports.push(port);
        answer = heard;
        if (heard !== "quiet") {
          ports = [port];
          break;
        }
      }
      if (!ports.length) throw new PairingFailed("unreachable");
    }

    let woken = false;
    for (let waits = 0; answer !== "shown"; ) {
      if (answer instanceof PairingError) {
        if (answer.code === 5) throw new PairingFailed("locked", answer.code);
        const seconds = pauseSeconds(answer.retryAfter, answer.code);
        if (seconds === undefined || waits++ >= 3) throw new PairingFailed("busy", answer.code, answer.retryAfter);
        onWait?.(seconds);
        await new Promise<void>((resolve) => setTimeout(() => resolve(), seconds * 1000));
        if (run !== pairRun) throw new PairingFailed("failed");
        answer = await ask(ports[0], PIN_WAIT);
        continue;
      }
      // The television is there but showed nothing: wake its code screen once, then ask again.
      if (woken) throw new PairingFailed("silent");
      woken = true;
      const release = await promptForCode(device.host);
      try {
        for (const port of ports) {
          answer = await ask(port, PIN_WAIT);
          if (answer !== "quiet" && answer !== "closed") {
            ports = [port];
            break;
          }
        }
      } finally {
        release();
      }
    }
  },

  /** Finishes pairing with the code from the television, keeps the keys on this phone and connects. */
  async finishPairing(code: string): Promise<void> {
    const current = pairing;
    if (!current) throw new PairingFailed("failed");
    try {
      const credentials = await current.session.pairFinish(code, PHONE_NAME);
      const mac = Array.from(randomBytes(6), (byte) => byte.toString(16).padStart(2, "0").toUpperCase()).join(":");
      saved = {
        ...current.device,
        phoneId: mac,
        ltpk: toHex(credentials.ltpk),
        ltsk: toHex(credentials.ltsk),
        atvId: toHex(credentials.atvId),
        clientId: toHex(credentials.clientId),
      };
      await linkStore.save(JSON.stringify(saved));
    } catch (error) {
      current.session.close();
      pairing = undefined;
      throw new PairingFailed(error instanceof PairingError ? "wrongCode" : "failed");
    }
    current.session.close();
    pairing = undefined;
    await connect();
  },

  cancelPairing(): void {
    pairRun++;
    pairing?.session.close();
    pairing = undefined;
  },

  /** Removes the pairing from this phone. */
  async forget(): Promise<void> {
    connectRun++;
    saved = undefined;
    const active = session;
    session = undefined;
    await linkStore.clear();
    publish({ state: "notLinked" });
    void active?.stop();
  },
};

export function useRemoteLink(): LinkSnapshot {
  return useSyncExternalStore(remoteLink.subscribe, remoteLink.getSnapshot, remoteLink.getSnapshot);
}
