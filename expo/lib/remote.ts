// Everything the remote can send, and the one place a real Apple TV link plugs in later.

export type RemoteKey =
  | "up"
  | "down"
  | "left"
  | "right"
  | "select"
  | "back"
  | "tv"
  | "playPause"
  | "volumeUp"
  | "volumeDown"
  | "mute"
  | "power";

export const keyLabels: Record<RemoteKey, string> = {
  up: "Yukarı",
  down: "Aşağı",
  left: "Sol",
  right: "Sağ",
  select: "Seç",
  back: "Geri",
  tv: "TV",
  playPause: "Oynat / Duraklat",
  volumeUp: "Ses aç",
  volumeDown: "Ses kıs",
  mute: "Sessiz",
  power: "Güç",
};

/** A finger travelling at least this far on the clickpad is a swipe, not a click. */
export const SWIPE_DISTANCE = 24;

/** The direction of a swipe across the clickpad, or undefined when the finger barely moved. */
export function swipeToKey(dx: number, dy: number): RemoteKey | undefined {
  if (Math.hypot(dx, dy) < SWIPE_DISTANCE) return undefined;
  if (Math.abs(dx) > Math.abs(dy)) return dx > 0 ? "right" : "left";
  return dy > 0 ? "down" : "up";
}

/** A click on the clickpad: the middle selects, the outer ring moves in the direction of the click. */
export function clickToKey(x: number, y: number, size: number): RemoteKey {
  const dx = x - size / 2;
  const dy = y - size / 2;
  if (Math.hypot(dx, dy) < size * 0.28) return "select";
  if (Math.abs(dx) > Math.abs(dy)) return dx > 0 ? "right" : "left";
  return dy > 0 ? "down" : "up";
}

export type LinkState = "notLinked" | "linked";

/**
 * The link to the Apple TV. Nothing is linked yet, so every send reports that it did not go out;
 * the screen shows that instead of pretending.
 */
export const remoteLink = {
  state: "notLinked" as LinkState,
  deviceName: undefined as string | undefined,
  sendKey(_key: RemoteKey): boolean {
    return false;
  },
  sendText(_text: string): boolean {
    return false;
  },
};
