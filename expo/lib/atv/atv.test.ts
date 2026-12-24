import { expect, test } from "bun:test";

import { archiveValue, readPlist, textInputArchive, Uid, writePlist } from "./bplist";
import { fromHex, fromUtf8, toHex, utf8 } from "./bytes";
import { OpackFloat, pack, unpack } from "./opack";
import { readTlv, writeTlv } from "./tlv8";
import { CompanionSession, PairingError } from "./companion";

test("opack writes the bytes Apple devices expect", () => {
  expect(toHex(pack({ _i: "_hidC", _t: 2 }))).toBe("e2425f69455f68696443425f740a");
  expect(toHex(pack(0x27))).toBe("2f");
  expect(toHex(pack(0x28))).toBe("3028");
  expect(toHex(pack(true))).toBe("01");
  expect(toHex(pack(new OpackFloat(1)))).toBe("36000000000000f03f");
  expect(toHex(pack(Uint8Array.of(1, 2)))).toBe("720102");
});

test("opack reads back what it wrote, and follows back-references", () => {
  const message = { _c: { name: "Oturma Odası", big: 5555 * 2 ** 32, list: [1, "a", null, false], data: new Uint8Array(300).fill(7) }, _x: 70000 };
  expect(unpack(pack(message))).toEqual(message);
  // "abc" once, then a reference to the first remembered value.
  expect(unpack(fromHex("d243616263a0"))).toEqual(["abc", "abc"]);
});

test("a long pairing value is split into chunks and joined again", () => {
  const key = new Uint8Array(384).map((_, i) => i % 251);
  const tlv = readTlv(writeTlv([[6, Uint8Array.of(3)], [3, key]]));
  expect(tlv.get(6)).toEqual(Uint8Array.of(3));
  expect(tlv.get(3)).toEqual(key);
});

test("text survives the trip through utf-8 and a keyboard archive", () => {
  const text = "şifre çğıöü 🙂";
  expect(fromUtf8(utf8(text))).toBe(text);
  const session = Uint8Array.from({ length: 16 }, (_, i) => i);
  const archive = textInputArchive(session, text);
  expect(archiveValue(archive, ["textOperations", "keyboardOutput", "insertionText"])).toBe(text);
  expect(archiveValue(archive, ["textOperations", "targetSessionUUID", "NS.uuidbytes"])).toEqual(session);
});

test("a property list with many entries reads back the same", () => {
  const value = { items: Array.from({ length: 40 }, (_, i) => `item ${i}`), ref: new Uid(3), n: 70000, ok: true };
  expect(readPlist(writePlist(value))).toEqual(value);
});

test("bytes survive the trip to the phone's socket part and back", async () => {
  const { fromBase64, toBase64 } = await import("./bytes");
  for (const size of [0, 1, 2, 3, 4, 255, 1000]) {
    const data = Uint8Array.from({ length: size }, (_, i) => (i * 37 + size) & 255);
    const text = toBase64(data);
    expect(text).toBe(Buffer.from(data).toString("base64"));
    expect([...fromBase64(text)]).toEqual([...data]);
  }
});

test("the television saying it keeps its volume to itself is remembered", () => {
  const session = new CompanionSession(async () => ({ write() {}, close() {} }), (n) => new Uint8Array(n));
  const hear = (flags: number) =>
    (session as unknown as { handle(frame: number, message: unknown): void }).handle(8, { _i: "_iMC", _t: 1, _c: { _mcF: flags } });
  expect(session.volumeControl).toBeUndefined();
  hear(0x0003);
  expect(session.volumeControl).toBe(false);
  hear(0x0103);
  expect(session.volumeControl).toBe(true);
});

test("a television that refuses to show its code says why and how long to wait", async () => {
  // Its answer: a "next" pairing frame carrying error 3 (wait) and 10 seconds.
  const body = pack({ _pd: writeTlv([[6, Uint8Array.of(2)], [7, Uint8Array.of(3)], [8, Uint8Array.of(10, 0)]]) });
  const frame = Uint8Array.of(4, 0, 0, body.length, ...body);
  const session = new CompanionSession(
    async (_host, _port, on) => ({ write: () => queueMicrotask(() => on.data(frame)), close() {} }),
    (n) => new Uint8Array(n),
  );
  await session.open("tv", 49153);
  const refusal = await session.pairStart().then(
    () => undefined,
    (error: unknown) => error,
  );
  expect(refusal).toBeInstanceOf(PairingError);
  expect((refusal as PairingError).code).toBe(3);
  expect((refusal as PairingError).retryAfter).toBe(10);
});
