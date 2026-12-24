// The conversation with the Apple TV: pairing with the on-screen code, the encrypted channel, keys and text.
// It talks through a `Dial` it is given, so the same code runs over the phone's Wi-Fi and in tests.

import { chacha20poly1305 } from "@noble/ciphers/chacha.js";
import { ed25519, x25519 } from "@noble/curves/ed25519.js";
import { hkdf } from "@noble/hashes/hkdf.js";
import { sha512 } from "@noble/hashes/sha2.js";

import { archiveValue, clearTextArchive, textInputArchive } from "./bplist";
import { concat, leBytes, sameBytes, toHex, utf8 } from "./bytes";
import { OpackFloat, type OpackDict, type OpackValue, pack, unpack } from "./opack";
import { srpProof } from "./srp";
import { readTlv, Tlv, writeTlv } from "./tlv8";

export type Transport = { write(data: Uint8Array): void; close(): void };
export type Dial = (
  host: string,
  port: number,
  on: { data(chunk: Uint8Array): void; close(): void },
  timeoutMs: number,
) => Promise<Transport>;

/** What the phone keeps after pairing; with it, later connections need no code. */
export type Credentials = { ltpk: Uint8Array; ltsk: Uint8Array; atvId: Uint8Array; clientId: Uint8Array };

export const Hid = {
  up: 1,
  down: 2,
  left: 3,
  right: 4,
  menu: 5,
  select: 6,
  home: 7,
  volumeUp: 8,
  volumeDown: 9,
  sleep: 12,
  wake: 13,
  playPause: 14,
} as const;

const Frame = { PS_Start: 3, PS_Next: 4, PV_Start: 5, PV_Next: 6, E_OPACK: 8 } as const;
const TIMEOUT = 5000;

/** The television refused the code, or no longer knows this phone. */
export class PairingError extends Error {
  /** `code` is the television's reason (3 wait, 5 too many tries, 6 or 7 busy); `retryAfter` the seconds it asks for. */
  constructor(
    message: string,
    readonly code?: number,
    readonly retryAfter?: number,
  ) {
    super(message);
  }
}

const derive = (salt: string, info: string, secret: Uint8Array) => hkdf(sha512, secret, utf8(salt), utf8(info), 32);
const nonce8 = (label: string) => concat(new Uint8Array(4), utf8(label));

function isDict(value: OpackValue | undefined): value is OpackDict {
  return typeof value === "object" && value !== null && !Array.isArray(value) && !(value instanceof Uint8Array) && !(value instanceof OpackFloat);
}

function pairingData(message: OpackDict): Map<number, Uint8Array> {
  const data = message._pd;
  if (!(data instanceof Uint8Array)) throw new PairingError("no pairing data");
  const tlv = readTlv(data);
  if (tlv.has(Tlv.Error)) {
    const wait = tlv.get(Tlv.BackOff);
    throw new PairingError("pairing refused", tlv.get(Tlv.Error)?.[0], wait ? leBytesToInt(wait) : undefined);
  }
  return tlv;
}

function need(tlv: Map<number, Uint8Array>, tag: number): Uint8Array {
  const value = tlv.get(tag);
  if (!value) throw new PairingError("incomplete pairing answer");
  return value;
}

type Waiter = { resolve(message: OpackDict): void; reject(error: Error): void; timer: ReturnType<typeof setTimeout> };

export class CompanionSession {
  onClose: (() => void) | undefined;
  private transport: Transport | undefined;
  private buffer: Uint8Array = new Uint8Array(0);
  private keys: { out: Uint8Array; in: Uint8Array } | undefined;
  private outCount = 0;
  private inCount = 0;
  private xid = 1 + Math.floor(Math.random() * 60000);
  private waiters = new Map<string, Waiter>();
  private setup: { secret: Uint8Array; salt: Uint8Array; serverPublic: Uint8Array } | undefined;
  private sid: bigint | undefined;
  private mutedFrom: number | undefined;
  /** Whether the television lets the Apple TV set its volume; undefined until the Apple TV has said. */
  volumeControl: boolean | undefined;

  constructor(
    private readonly dial: Dial,
    private readonly random: (size: number) => Uint8Array,
  ) {}

  get connected(): boolean {
    return this.transport !== undefined;
  }

  async open(host: string, port: number, timeoutMs = 3000): Promise<void> {
    this.transport = await this.dial(
      host,
      port,
      {
        data: (chunk) => this.receive(chunk),
        close: () => this.dropped(),
      },
      timeoutMs,
    );
  }

  close(): void {
    const transport = this.transport;
    this.transport = undefined;
    this.failAll(new Error("closed"));
    transport?.close();
  }

  // Pairing, step one: the television shows its code.
  async pairStart(timeoutMs = TIMEOUT): Promise<void> {
    const answer = await this.exchangeAuth(
      Frame.PS_Start,
      { _pd: writeTlv([[Tlv.Method, Uint8Array.of(0)], [Tlv.SeqNo, Uint8Array.of(1)]]), _pwTy: 1 },
      timeoutMs,
    );
    const tlv = pairingData(answer);
    this.setup = { secret: this.random(32), salt: need(tlv, Tlv.Salt), serverPublic: need(tlv, Tlv.PublicKey) };
  }

  // Pairing, step two: the code proves the person can see the television; both sides swap long-term keys.
  async pairFinish(code: string, name: string): Promise<Credentials> {
    if (!this.setup) throw new Error("pairing not started");
    const srp = srpProof(code, this.setup.salt, this.setup.serverPublic, this.setup.secret);
    const m4 = pairingData(
      await this.exchangeAuth(Frame.PS_Next, {
        _pd: writeTlv([[Tlv.SeqNo, Uint8Array.of(3)], [Tlv.PublicKey, srp.publicKey], [Tlv.Proof, srp.proof]]),
        _pwTy: 1,
      }),
    );
    if (!sameBytes(need(m4, Tlv.Proof), srp.expectedServerProof)) throw new PairingError("television proof mismatch");

    const ltsk = this.random(32);
    const ltpk = ed25519.getPublicKey(ltsk);
    const clientId = utf8(uuid(this.random(16)));
    const signKey = derive("Pair-Setup-Controller-Sign-Salt", "Pair-Setup-Controller-Sign-Info", srp.sessionKey);
    const sessionKey = derive("Pair-Setup-Encrypt-Salt", "Pair-Setup-Encrypt-Info", srp.sessionKey);
    const inner = writeTlv([
      [Tlv.Identifier, clientId],
      [Tlv.PublicKey, ltpk],
      [Tlv.Signature, ed25519.sign(concat(signKey, clientId, ltpk), ltsk)],
      [Tlv.Name, pack({ name })],
    ]);
    const m6 = pairingData(
      await this.exchangeAuth(Frame.PS_Next, {
        _pd: writeTlv([
          [Tlv.SeqNo, Uint8Array.of(5)],
          [Tlv.EncryptedData, chacha20poly1305(sessionKey, nonce8("PS-Msg05")).encrypt(inner)],
        ]),
        _pwTy: 1,
      }),
    );
    let theirs: Map<number, Uint8Array>;
    try {
      theirs = readTlv(chacha20poly1305(sessionKey, nonce8("PS-Msg06")).decrypt(need(m6, Tlv.EncryptedData)));
    } catch {
      throw new PairingError("could not read the television's keys");
    }
    this.setup = undefined;
    return { ltpk: need(theirs, Tlv.PublicKey), ltsk, atvId: need(theirs, Tlv.Identifier), clientId };
  }

  /** Proves both sides hold the keys from pairing, switches the channel to encrypted and opens the remote session. */
  async start(credentials: Credentials, phone: { name: string; id: string }): Promise<void> {
    const secret = this.random(32);
    const publicKey = x25519.getPublicKey(secret);
    const m2 = pairingData(
      await this.exchangeAuth(Frame.PV_Start, {
        _pd: writeTlv([[Tlv.SeqNo, Uint8Array.of(1)], [Tlv.PublicKey, publicKey]]),
        _auTy: 4,
      }),
    );
    const theirPublic = need(m2, Tlv.PublicKey);
    const shared = x25519.getSharedSecret(secret, theirPublic);
    const verifyKey = derive("Pair-Verify-Encrypt-Salt", "Pair-Verify-Encrypt-Info", shared);

    let inner: Map<number, Uint8Array>;
    try {
      inner = readTlv(chacha20poly1305(verifyKey, nonce8("PV-Msg02")).decrypt(need(m2, Tlv.EncryptedData)));
    } catch {
      throw new PairingError("could not verify the television");
    }
    const theirId = need(inner, Tlv.Identifier);
    if (!sameBytes(theirId, credentials.atvId)) throw new PairingError("a different television answered");
    if (!ed25519.verify(need(inner, Tlv.Signature), concat(theirPublic, theirId, publicKey), credentials.ltpk)) {
      throw new PairingError("television signature mismatch");
    }
    const answer = writeTlv([
      [Tlv.Identifier, credentials.clientId],
      [Tlv.Signature, ed25519.sign(concat(publicKey, credentials.clientId, theirPublic), credentials.ltsk)],
    ]);
    pairingData(
      await this.exchangeAuth(Frame.PV_Next, {
        _pd: writeTlv([
          [Tlv.SeqNo, Uint8Array.of(3)],
          [Tlv.EncryptedData, chacha20poly1305(verifyKey, nonce8("PV-Msg03")).encrypt(answer)],
        ]),
      }),
    );
    this.keys = { out: derive("", "ClientEncrypt-main", shared), in: derive("", "ServerEncrypt-main", shared) };

    await this.request("_systemInfo", {
      _bf: 0,
      _cf: 512,
      _clFl: 128,
      _i: phone.id.replace(/:/g, "").toLowerCase(),
      _idsID: credentials.clientId,
      _pubID: phone.id,
      _sf: 256,
      _sv: "170.18",
      model: "iPhone14,3",
      name: phone.name,
    });
    await this.request("_touchStart", { _height: new OpackFloat(1000), _tFl: 0, _width: new OpackFloat(1000) });
    const localSid = Number(leBytesToInt(this.random(4)));
    const session = await this.request("_sessionStart", { _srvT: "com.apple.tvremoteservices", _sid: localSid });
    const remoteSid = isDict(session._c) ? session._c._sid : undefined;
    if (typeof remoteSid === "number" || typeof remoteSid === "bigint") this.sid = (BigInt(remoteSid) << 32n) | BigInt(localSid);
    // Older and newer televisions differ here; the remote works without these two.
    await this.request("TVRCSessionStart", { ProtocolVersionKey: "1.2" }).catch(() => undefined);
    await this.request("_tiStart", {}).catch(() => undefined);
    this.event("_interest", { _regEvents: ["_iMC"] });
  }

  /** One key press: down, then up. */
  async press(command: number): Promise<void> {
    // Both halves go out at once, in order, so a press costs one trip to the television instead of two.
    await Promise.all([
      this.request("_hidC", { _hBtS: 1, _hidC: command }),
      this.request("_hidC", { _hBtS: 2, _hidC: command }),
    ]);
  }

  /** Wakes a sleeping television and puts an awake one to sleep. Returns what it did. */
  async togglePower(): Promise<"wake" | "sleep"> {
    const state = await this.request("FetchAttentionState", {}).then(
      (answer) => (isDict(answer._c) ? answer._c.state : undefined),
      () => undefined,
    );
    const asleep = state === 1;
    await this.request("_hidC", { _hBtS: 2, _hidC: asleep ? Hid.wake : Hid.sleep });
    return asleep ? "wake" : "sleep";
  }

  /** Silences the sound and brings it back. False when this television does not let the Apple TV set its volume. */
  async toggleMute(): Promise<boolean> {
    if (this.volumeControl === false) return false;
    try {
      const answer = await this.request("_mcc", { _mcc: 5 });
      const volume = isDict(answer._c) ? answer._c._vol : undefined;
      if (typeof volume !== "number") return false;
      if (volume > 0) {
        this.mutedFrom = volume;
        await this.request("_mcc", { _mcc: 6, _vol: new OpackFloat(0) });
      } else {
        await this.request("_mcc", { _mcc: 6, _vol: new OpackFloat(this.mutedFrom ?? 0.25) });
        this.mutedFrom = undefined;
      }
      return true;
    } catch {
      return false;
    }
  }

  /** Types into the field focused on the television. False when no field is waiting for text. */
  async typeText(text: string, replace = false): Promise<boolean> {
    await this.request("_tiStop", {}).catch(() => undefined);
    const answer = await this.request("_tiStart", {});
    const archive = isDict(answer._c) ? answer._c._tiD : undefined;
    if (!(archive instanceof Uint8Array)) return false;
    const sessionUuid = archiveValue(archive, ["sessionUUID"]);
    if (!(sessionUuid instanceof Uint8Array)) return false;
    if (replace) this.event("_tiC", { _tiV: 1, _tiD: clearTextArchive(sessionUuid) });
    if (text) this.event("_tiC", { _tiV: 1, _tiD: textInputArchive(sessionUuid, text) });
    return true;
  }

  /** Says goodbye so the television frees the session. */
  async stop(): Promise<void> {
    try {
      if (this.sid !== undefined) await this.request("_sessionStop", { _srvT: "com.apple.tvremoteservices", _sid: this.sid });
    } catch {
      // The connection is going away either way.
    }
    this.close();
  }

  private request(identifier: string, content: OpackDict): Promise<OpackDict> {
    const xid = this.xid++;
    return this.exchange(`x${xid}`, Frame.E_OPACK, { _i: identifier, _t: 2, _c: content, _x: xid }, TIMEOUT);
  }

  private event(identifier: string, content: OpackDict): void {
    this.send(Frame.E_OPACK, pack({ _i: identifier, _t: 1, _c: content, _x: this.xid++ }));
  }

  private exchangeAuth(frame: number, message: OpackDict, timeoutMs = TIMEOUT): Promise<OpackDict> {
    // The answer to a start frame arrives as a "next" frame.
    const answerFrame = frame === Frame.PS_Start ? Frame.PS_Next : frame === Frame.PV_Start ? Frame.PV_Next : frame;
    return this.exchange(`f${answerFrame}`, frame, { ...message, _x: this.xid++ }, timeoutMs);
  }

  private exchange(key: string, frame: number, message: OpackDict, timeoutMs: number): Promise<OpackDict> {
    return new Promise<OpackDict>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waiters.delete(key);
        reject(new Error("timeout"));
      }, timeoutMs);
      this.waiters.set(key, { resolve, reject, timer });
      try {
        this.send(frame, pack(message));
      } catch (error) {
        clearTimeout(timer);
        this.waiters.delete(key);
        reject(error instanceof Error ? error : new Error("send failed"));
      }
    });
  }

  private send(frame: number, payload: Uint8Array): void {
    if (!this.transport) throw new Error("not connected");
    const sealed = this.keys && payload.length > 0;
    const length = payload.length + (sealed ? 16 : 0);
    const header = Uint8Array.of(frame, (length >> 16) & 0xff, (length >> 8) & 0xff, length & 0xff);
    const body =
      this.keys && sealed ? chacha20poly1305(this.keys.out, leBytes(this.outCount++, 12), header).encrypt(payload) : payload;
    this.transport.write(concat(header, body));
  }

  private receive(chunk: Uint8Array): void {
    this.buffer = concat(this.buffer, chunk);
    while (this.buffer.length >= 4) {
      const length = (this.buffer[1] << 16) | (this.buffer[2] << 8) | this.buffer[3];
      if (this.buffer.length < 4 + length) return;
      const header = this.buffer.slice(0, 4);
      let payload = this.buffer.slice(4, 4 + length);
      this.buffer = this.buffer.slice(4 + length);
      try {
        if (this.keys && payload.length > 0) {
          payload = chacha20poly1305(this.keys.in, leBytes(this.inCount++, 12), header).decrypt(payload);
        }
        if (payload.length > 0) this.handle(header[0], unpack(payload));
      } catch {
        // A frame that cannot be read means the two sides are out of step: start over.
        this.close();
        this.onClose?.();
        return;
      }
    }
  }

  private handle(frame: number, message: OpackValue): void {
    if (!isDict(message)) return;
    if (message._t === 1 && message._i === "_iMC" && isDict(message._c)) {
      const flags = message._c._mcF;
      if (typeof flags === "number" || typeof flags === "bigint") this.volumeControl = (Number(flags) & 0x100) !== 0;
      return;
    }
    let key: string | undefined;
    if (frame === Frame.PS_Next || frame === Frame.PV_Next) key = `f${frame}`;
    else if (message._t === 3) key = `x${String(message._x)}`;
    const waiter = key ? this.waiters.get(key) : undefined;
    if (!key || !waiter) return;
    this.waiters.delete(key);
    clearTimeout(waiter.timer);
    if ("_em" in message) waiter.reject(new Error(String(message._em)));
    else waiter.resolve(message);
  }

  private dropped(): void {
    if (!this.transport) return;
    this.transport = undefined;
    this.failAll(new Error("connection lost"));
    this.onClose?.();
  }

  private failAll(error: Error): void {
    for (const waiter of this.waiters.values()) {
      clearTimeout(waiter.timer);
      waiter.reject(error);
    }
    this.waiters.clear();
  }
}

function leBytesToInt(data: Uint8Array): number {
  return data.reduce((value, byte, i) => value + byte * 2 ** (8 * i), 0);
}

function uuid(random: Uint8Array): string {
  const bytes = random.slice(0, 16);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = toHex(bytes);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
