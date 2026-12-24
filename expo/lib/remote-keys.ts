// The remote's keys and the small rules around them; no phone APIs, so tests can run them.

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

/** While the finger keeps sliding, every further stretch of this length moves one more step. */
export const SWIPE_REPEAT = 30;

/** The direction of a swipe across the clickpad, or undefined when the finger barely moved. */
export function swipeToKey(dx: number, dy: number, distance = SWIPE_DISTANCE): RemoteKey | undefined {
  if (Math.hypot(dx, dy) < distance) return undefined;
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

/** The ports an Apple TV picks its remote service from, lowest first. */
export function candidatePorts(known?: number): number[] {
  const range = Array.from({ length: 24 }, (_, i) => 49152 + i);
  return known ? [known, ...range.filter((port) => port !== known)] : range;
}

/** A pairing code is the four digits the television shows; spaces and dashes typed with it are ignored. */
export function cleanCode(typed: string): string | undefined {
  const digits = typed.replace(/[\s-]/g, "");
  return /^\d{4}$/.test(digits) ? digits : undefined;
}

/**
 * After the television refuses a pairing request: the seconds to pause before asking again, or undefined when asking
 * again will not help. Reasons 3 (wait), 6 and 7 (busy) pass by themselves; a wait over a minute is left to the person.
 */
export function pauseSeconds(retryAfter?: number, code?: number): number | undefined {
  if (code !== undefined && code !== 3 && code !== 6 && code !== 7) return undefined;
  if (retryAfter !== undefined && retryAfter > 60) return undefined;
  return Math.max(retryAfter ?? 3, 2);
}
