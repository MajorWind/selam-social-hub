// A small binary property list reader and writer: the Apple TV wraps keyboard text in this format.

import { concat, utf8 } from "./bytes";

/** A reference to another entry of an archive's object table. */
export class Uid {
  constructor(readonly index: number) {}
}

export type Plist = null | boolean | number | string | Uint8Array | Uid | Plist[] | { [key: string]: Plist };

function beBytes(value: number, size: number): Uint8Array {
  const out = new Uint8Array(size);
  let v = value;
  for (let i = size - 1; i >= 0; i--) {
    out[i] = v % 256;
    v = Math.floor(v / 256);
  }
  return out;
}

function beNumber(data: Uint8Array): number {
  let v = 0;
  for (const b of data) v = v * 256 + b;
  return v;
}

function intObject(value: number): Uint8Array {
  if (value < 0x100) return concat(Uint8Array.of(0x10), beBytes(value, 1));
  if (value < 0x10000) return concat(Uint8Array.of(0x11), beBytes(value, 2));
  if (value < 0x100000000) return concat(Uint8Array.of(0x12), beBytes(value, 4));
  return concat(Uint8Array.of(0x13), beBytes(value, 8));
}

function head(type: number, count: number): Uint8Array {
  return count < 15 ? Uint8Array.of(type | count) : concat(Uint8Array.of(type | 0xf), intObject(count));
}

export function writePlist(root: Plist): Uint8Array {
  // Every value becomes one entry of the object table; containers point at their children by index.
  const nodes: Plist[] = [];
  const children: number[][] = [];
  const add = (value: Plist): number => {
    const index = nodes.length;
    nodes.push(value);
    children.push([]);
    if (Array.isArray(value)) children[index] = value.map(add);
    else if (value !== null && typeof value === "object" && !(value instanceof Uint8Array) && !(value instanceof Uid)) {
      const keys = Object.keys(value).map(add);
      children[index] = keys.concat(Object.values(value).map(add));
    }
    return index;
  };
  add(root);

  const refSize = nodes.length < 0x100 ? 1 : 2;
  const refs = (list: number[]) => concat(...list.map((i) => beBytes(i, refSize)));
  const encoded = nodes.map((value, index): Uint8Array => {
    if (value === null) return Uint8Array.of(0x00);
    if (typeof value === "boolean") return Uint8Array.of(value ? 0x09 : 0x08);
    if (typeof value === "number") return intObject(value);
    if (typeof value === "string") {
      if (/^[\x00-\x7f]*$/.test(value)) return concat(head(0x50, value.length), utf8(value));
      const units = new Uint8Array(value.length * 2);
      for (let i = 0; i < value.length; i++) units.set(beBytes(value.charCodeAt(i), 2), i * 2);
      return concat(head(0x60, value.length), units);
    }
    if (value instanceof Uint8Array) return concat(head(0x40, value.length), value);
    if (value instanceof Uid) return Uint8Array.of(0x80, value.index);
    if (Array.isArray(value)) return concat(head(0xa0, value.length), refs(children[index]));
    return concat(head(0xd0, children[index].length / 2), refs(children[index]));
  });

  const offsets: number[] = [];
  let at = 8;
  for (const e of encoded) {
    offsets.push(at);
    at += e.length;
  }
  const offsetSize = at < 0x100 ? 1 : at < 0x10000 ? 2 : 4;
  return concat(
    utf8("bplist00"),
    ...encoded,
    ...offsets.map((o) => beBytes(o, offsetSize)),
    new Uint8Array(6),
    Uint8Array.of(offsetSize, refSize),
    beBytes(nodes.length, 8),
    beBytes(0, 8),
    beBytes(at, 8),
  );
}

export function readPlist(data: Uint8Array): Plist {
  if (data.length < 40) throw new Error("plist: too short");
  const trailer = data.subarray(data.length - 32);
  const offsetSize = trailer[6];
  const refSize = trailer[7];
  const count = beNumber(trailer.subarray(8, 16));
  const top = beNumber(trailer.subarray(16, 24));
  const table = beNumber(trailer.subarray(24, 32));
  const offsetOf = (i: number) => beNumber(data.subarray(table + i * offsetSize, table + (i + 1) * offsetSize));

  const read = (index: number, depth: number): Plist => {
    if (index >= count || depth > 32) throw new Error("plist: bad reference");
    let at = offsetOf(index);
    const marker = data[at++];
    const type = marker & 0xf0;
    let size = marker & 0x0f;
    if (type === 0x00) return marker === 0x09 ? true : marker === 0x08 ? false : null;
    if (type === 0x10) return beNumber(data.subarray(at, at + (1 << size)));
    if (type === 0x20) {
      const view = new DataView(data.slice(at, at + (1 << size)).buffer);
      return size === 2 ? view.getFloat32(0) : view.getFloat64(0);
    }
    if (type === 0x30) return new DataView(data.slice(at, at + 8).buffer).getFloat64(0);
    if (type === 0x80) return new Uid(beNumber(data.subarray(at, at + size + 1)));
    if (size === 0xf) {
      const width = 1 << (data[at++] & 0x0f);
      size = beNumber(data.subarray(at, at + width));
      at += width;
    }
    if (type === 0x40) return data.slice(at, at + size);
    if (type === 0x50) return String.fromCharCode(...data.subarray(at, at + size));
    if (type === 0x60) {
      let out = "";
      for (let i = 0; i < size; i++) out += String.fromCharCode(beNumber(data.subarray(at + i * 2, at + i * 2 + 2)));
      return out;
    }
    const ref = (i: number) => beNumber(data.subarray(at + i * refSize, at + (i + 1) * refSize));
    if (type === 0xa0) return Array.from({ length: size }, (_, i) => read(ref(i), depth + 1));
    if (type === 0xd0) {
      const out: { [key: string]: Plist } = {};
      for (let i = 0; i < size; i++) out[String(read(ref(i), depth + 1))] = read(ref(size + i), depth + 1);
      return out;
    }
    throw new Error(`plist: unknown type ${marker.toString(16)}`);
  };
  return read(top, 0);
}

/** Follows a path of keys through a keyed archive, resolving references into its object table. */
export function archiveValue(archive: Uint8Array, path: string[]): Plist | undefined {
  const root = readPlist(archive);
  if (root === null || typeof root !== "object" || Array.isArray(root) || root instanceof Uint8Array || root instanceof Uid) {
    return undefined;
  }
  const objects = root.$objects;
  let element: Plist | undefined = root.$top;
  for (const key of path) {
    if (element === null || typeof element !== "object" || Array.isArray(element) || element instanceof Uint8Array || element instanceof Uid) {
      return undefined;
    }
    element = element[key];
    if (element instanceof Uid) element = Array.isArray(objects) ? objects[element.index] : undefined;
    if (element === undefined) return undefined;
  }
  return element;
}

const classInfo = (name: string): Plist => ({ $classname: name, $classes: [name, "NSObject"] });

/** The archive that types `text` into the field the Apple TV has focused. */
export function textInputArchive(sessionUuid: Uint8Array, text: string): Uint8Array {
  return writePlist({
    $version: 100000,
    $archiver: "RTIKeyedArchiver",
    $top: { textOperations: new Uid(1) },
    $objects: [
      "$null",
      { keyboardOutput: new Uid(2), $class: new Uid(7), targetSessionUUID: new Uid(5) },
      { insertionText: new Uid(3), $class: new Uid(4) },
      text,
      classInfo("TIKeyboardOutput"),
      { "NS.uuidbytes": sessionUuid, $class: new Uid(6) },
      classInfo("NSUUID"),
      classInfo("RTITextOperations"),
    ],
  });
}

/** The archive that empties the field the Apple TV has focused. */
export function clearTextArchive(sessionUuid: Uint8Array): Uint8Array {
  return writePlist({
    $version: 100000,
    $archiver: "RTIKeyedArchiver",
    $top: { textOperations: new Uid(1) },
    $objects: [
      "$null",
      { $class: new Uid(7), targetSessionUUID: new Uid(5), keyboardOutput: new Uid(2), textToAssert: new Uid(4) },
      { $class: new Uid(3) },
      classInfo("TIKeyboardOutput"),
      "",
      { "NS.uuidbytes": sessionUuid, $class: new Uid(6) },
      classInfo("NSUUID"),
      classInfo("RTITextOperations"),
    ],
  });
}
