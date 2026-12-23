// The password proof used while pairing: the code shown on the television never leaves the phone.

import { sha512 } from "@noble/hashes/sha2.js";

import { concat, fromHex, toHex, utf8 } from "./bytes";

// The 3072-bit group every Apple device uses for pairing (RFC 5054).
const N = BigInt(
  "0xffffffffffffffffc90fdaa22168c234c4c6628b80dc1cd129024e088a67cc74020bbea63b139b22514a08798e3404ddef9519b3cd3a431b302b0a6df25f14374fe1356d6d51c245e485b576625e7ec6f44c42e9a637ed6b0bff5cb6f406b7edee386bfb5a899fa5ae9f24117c4b1fe649286651ece45b3dc2007cb8a163bf0598da48361c55d39a69163fa8fd24cf5f83655d23dca3ad961c62f356208552bb9ed529077096966d670c354e4abc9804f1746c08ca18217c32905e462e36ce3be39e772c180e86039b2783a2ec07a28fb5c55df06f4c52c9de2bcbf6955817183995497cea956ae515d2261898fa051015728e5a8aaac42dad33170d04507a33a85521abdf1cba64ecfb850458dbef0a8aea71575d060c7db3970f85a6e1e4c7abf5ae8cdb0933d71e8c94e04a25619dcee3d2261ad2ee6bf12ffa06d98a0864d87602733ec86a64521f2b18177b200cbbe117577a615d6c770988c0bad946e208e24fa074e5ab3143db5bfce0fd108e4b82d120a93ad2caffffffffffffffff",
);
const G = 5n;
const WIDTH = 384;

function toBytes(value: bigint): Uint8Array {
  return fromHex(value.toString(16));
}

function toInt(data: Uint8Array): bigint {
  return data.length ? BigInt(`0x${toHex(data)}`) : 0n;
}

function pad(value: bigint): Uint8Array {
  const raw = toBytes(value);
  const out = new Uint8Array(WIDTH);
  out.set(raw, WIDTH - raw.length);
  return out;
}

function modPow(base: bigint, exponent: bigint, mod: bigint): bigint {
  let result = 1n;
  let b = ((base % mod) + mod) % mod;
  let e = exponent;
  while (e > 0n) {
    if (e & 1n) result = (result * b) % mod;
    b = (b * b) % mod;
    e >>= 1n;
  }
  return result;
}

const hash = (...parts: Uint8Array[]) => sha512(concat(...parts));
// Numbers enter a hash without leading zero bytes, as the Apple TV computes them.
const trimmed = (data: Uint8Array) => toBytes(toInt(data));

export type SrpProof = { publicKey: Uint8Array; proof: Uint8Array; sessionKey: Uint8Array; expectedServerProof: Uint8Array };

/** Answers the television's challenge for the code the person typed. */
export function srpProof(code: string, salt: Uint8Array, serverPublic: Uint8Array, secret: Uint8Array): SrpProof {
  const user = "Pair-Setup";
  const a = toInt(secret);
  const A = modPow(G, a, N);
  const B = toInt(serverPublic);
  if (B % N === 0n) throw new Error("srp: bad server key");

  const k = toInt(hash(toBytes(N), pad(G)));
  const u = toInt(hash(pad(A), pad(B)));
  const x = toInt(hash(trimmed(salt), hash(utf8(`${user}:${code}`))));
  const v = modPow(G, x, N);
  const S = modPow(B - k * v, a + u * x, N);
  const K = hash(toBytes(S));

  const xor = toInt(hash(toBytes(N))) ^ toInt(hash(toBytes(G)));
  const proof = hash(toBytes(xor), trimmed(hash(utf8(user))), trimmed(salt), toBytes(A), toBytes(B), K);
  return { publicKey: toBytes(A), proof, sessionKey: K, expectedServerProof: hash(toBytes(A), proof, K) };
}
