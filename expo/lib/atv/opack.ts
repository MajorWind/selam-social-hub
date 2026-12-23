// OPACK, the compact encoding Apple devices use for the messages of the remote link.

import { concat, fromUtf8, leBytes, leNumber, utf8 } from "./bytes";

/** A number that must travel as a floating point value even when it is whole. */
export class OpackFloat {
  constructor(readonly value: number) {}
}

export type OpackValue =
  | null
  | boolean
  | number
  | bigint
  | string
  | Uint8Array
  | OpackFloat
  | OpackValue[]
  | { [key: string]: OpackValue };

export type OpackDict = { [key: string]: OpackValue };

function sized(first: number, base: number, length: number, body: Uint8Array): Uint8Array {
  if (length <= 0x20) return concat(Uint8Array.of(first + length), body);
  if (length <= 0xff) return concat(Uint8Array.of(base + 1), leBytes(length, 1), body);
  if (length <= 0xffff) return concat(Uint8Array.of(base + 2), leBytes(length, 2), body);
  return concat(Uint8Array.of(base + (base === 0x60 ? 4 : 3)), leBytes(length, 4), body);
}

export function pack(value: OpackValue): Uint8Array {
  if (value === null || value === undefined) return Uint8Array.of(0x04);
  if (typeof value === "boolean") return Uint8Array.of(value ? 1 : 2);
  if (value instanceof OpackFloat || (typeof value === "number" && (!Number.isInteger(value) || value < 0))) {
    const out = new Uint8Array(9);
    out[0] = 0x36;
    new DataView(out.buffer).setFloat64(1, value instanceof OpackFloat ? value.value : value, true);
    return out;
  }
  if (typeof value === "number" || typeof value === "bigint") {
    const v = BigInt(value);
    if (v < 0x28n) return Uint8Array.of(Number(v) + 8);
    if (v <= 0xffn) return concat(Uint8Array.of(0x30), leBytes(v, 1));
    if (v <= 0xffffn) return concat(Uint8Array.of(0x31), leBytes(v, 2));
    if (v <= 0xffffffffn) return concat(Uint8Array.of(0x32), leBytes(v, 4));
    return concat(Uint8Array.of(0x33), leBytes(v, 8));
  }
  if (typeof value === "string") {
    const body = utf8(value);
    return sized(0x40, 0x60, body.length, body);
  }
  if (value instanceof Uint8Array) return sized(0x70, 0x90, value.length, value);
  if (Array.isArray(value)) {
    const body = concat(...value.map(pack));
    const head = Uint8Array.of(0xd0 + Math.min(value.length, 0xf));
    return value.length >= 0xf ? concat(head, body, Uint8Array.of(0x03)) : concat(head, body);
  }
  const entries = Object.entries(value);
  const body = concat(...entries.flatMap(([k, v]) => [pack(k), pack(v)]));
  const head = Uint8Array.of(0xe0 + Math.min(entries.length, 0xf));
  return entries.length >= 0xf ? concat(head, body, Uint8Array.of(0x03)) : concat(head, body);
}

class Reader {
  at = 0;
  // Values the sender may refer back to by position instead of repeating them.
  seen: OpackValue[] = [];
  private keys = new Set<string>();
  constructor(readonly data: Uint8Array) {}

  take(n: number): Uint8Array {
    if (this.at + n > this.data.length) throw new Error("opack: truncated");
    const out = this.data.subarray(this.at, this.at + n);
    this.at += n;
    return out;
  }

  remember(value: OpackValue) {
    const key =
      value instanceof Uint8Array ? `b:${Array.from(value).join(",")}` : typeof value === "string" ? `s:${value}` : `n:${String(value)}`;
    if (this.keys.has(key)) return;
    this.keys.add(key);
    this.seen.push(value);
  }

  read(): OpackValue {
    const t = this.take(1)[0];
    if (t === 0x01) return true;
    if (t === 0x02) return false;
    if (t === 0x04) return null;
    if (t >= 0x08 && t <= 0x2f) return t - 8;
    let value: OpackValue;
    if (t === 0x05) value = this.take(16).slice();
    else if (t === 0x06) value = leNumber(this.take(8));
    else if (t === 0x35) value = new DataView(this.take(4).slice().buffer).getFloat32(0, true);
    else if (t === 0x36) value = new DataView(this.take(8).slice().buffer).getFloat64(0, true);
    else if ((t & 0xf0) === 0x30) value = leNumber(this.take(1 << (t & 0xf)));
    else if (t >= 0x40 && t <= 0x60) value = fromUtf8(this.take(t - 0x40));
    else if (t > 0x60 && t <= 0x64) value = fromUtf8(this.take(Number(leNumber(this.take(t & 0xf)))));
    else if (t >= 0x70 && t <= 0x90) value = this.take(t - 0x70).slice();
    else if (t >= 0x91 && t <= 0x94) value = this.take(Number(leNumber(this.take(1 << ((t & 0xf) - 1))))).slice();
    else if (t >= 0xa0 && t <= 0xc0) return this.seen[t - 0xa0] ?? null;
    else if (t >= 0xc1 && t <= 0xc4) return this.seen[Number(leNumber(this.take(t - 0xc0)))] ?? null;
    else if ((t & 0xf0) === 0xd0) {
      const count = t & 0xf;
      const out: OpackValue[] = [];
      if (count === 0xf) {
        while (this.data[this.at] !== 0x03) out.push(this.read());
        this.at += 1;
      } else for (let i = 0; i < count; i++) out.push(this.read());
      return out;
    } else if ((t & 0xe0) === 0xe0) {
      const count = t & 0xf;
      const out: OpackDict = {};
      const pair = () => {
        const key = this.read();
        out[String(key)] = this.read();
      };
      if (count === 0xf) {
        while (this.data[this.at] !== 0x03) pair();
        this.at += 1;
      } else for (let i = 0; i < count; i++) pair();
      return out;
    } else throw new Error(`opack: unknown type ${t.toString(16)}`);
    this.remember(value);
    return value;
  }
}

export function unpack(data: Uint8Array): OpackValue {
  return new Reader(data).read();
}
