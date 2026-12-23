// TLV8: the tag/length/value list used during pairing.

import { concat } from "./bytes";

export const Tlv = {
  Method: 0x00,
  Identifier: 0x01,
  Salt: 0x02,
  PublicKey: 0x03,
  Proof: 0x04,
  EncryptedData: 0x05,
  SeqNo: 0x06,
  Error: 0x07,
  BackOff: 0x08,
  Signature: 0x0a,
  Name: 0x11,
} as const;

export function writeTlv(entries: [number, Uint8Array][]): Uint8Array {
  const parts: Uint8Array[] = [];
  for (const [tag, value] of entries) {
    // A value longer than 255 bytes repeats its tag, one chunk after another.
    for (let at = 0; at < value.length; at += 255) {
      const chunk = value.subarray(at, at + 255);
      parts.push(Uint8Array.of(tag, chunk.length), chunk);
    }
  }
  return concat(...parts);
}

export function readTlv(data: Uint8Array): Map<number, Uint8Array> {
  const out = new Map<number, Uint8Array>();
  let at = 0;
  while (at + 2 <= data.length) {
    const tag = data[at];
    const value = data.subarray(at + 2, at + 2 + data[at + 1]);
    out.set(tag, out.has(tag) ? concat(out.get(tag) as Uint8Array, value) : value.slice());
    at += 2 + data[at + 1];
  }
  return out;
}
