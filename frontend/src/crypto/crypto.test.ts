import { describe, expect, it } from "vitest";
import {
  decodeCrockford128,
  encodeCrockford128,
  formatSecretInput,
  inspectSecretInput,
  parseSecretString,
} from "@/crypto/crockford";
import {
  computeKeyConfirmMAC,
  deriveSessionKeys,
  generateECDHKeyPair,
  verifyPeerKeyConfirmMAC,
} from "@/crypto/ecdh";
import { SessionCipher, ZERO_FILE_ID } from "@/crypto/cipher";
import { EcdhHandshake } from "@/crypto/ecdhHandshake";
import { FrameType } from "@/types/protocol";

describe("Secret encoding invariants", () => {
  it("round-trips 16 random bytes through unified 28-char Crockford Base32 with 2-char check", () => {
    const raw = new Uint8Array(16);
    crypto.getRandomValues(raw);

    const crock = encodeCrockford128(raw);
    expect(crock.replace(/-/g, "")).toHaveLength(28);
    expect(crock).toMatch(/^[0-9A-Z]{4}(-[0-9A-Z]{4}){6}$/);
    expect(decodeCrockford128(crock)).toEqual(raw);
    expect(parseSecretString(`https://example.com/#${crock}`)).toEqual(raw);

    const mutated = crock.slice(0, -1) + (crock.endsWith("0") ? "1" : "0");
    expect(decodeCrockford128(mutated)).toBeNull();

    const flat = crock.replace(/-/g, "");
    const swapped = flat[1] + flat[0] + flat.slice(2);
    if (swapped !== flat) {
      expect(decodeCrockford128(swapped)).toBeNull();
    }

    expect(inspectSecretInput("")).toEqual({ status: "empty" });
    expect(inspectSecretInput(`https://example.com/#${crock}`)).toEqual({ status: "valid", kind: "url" });
    expect(inspectSecretInput(crock)).toEqual({ status: "valid", kind: "code" });
    expect(inspectSecretInput(mutated)).toEqual({ status: "invalid" });
    expect(inspectSecretInput(crock.slice(0, 8))).toEqual({ status: "incomplete", length: 7 });

    const flatLower = flat.toLowerCase();
    expect(formatSecretInput(flatLower, "")).toBe(crock);
    expect(formatSecretInput("7xk9", "7xk")).toBe("7XK9-");
    expect(formatSecretInput("7XK9", "7XK9-")).toBe("7XK9");
    expect(formatSecretInput("7XK9m", "7XK9")).toBe("7XK9-M");
    expect(formatSecretInput(`https://example.com/#${crock}`, "")).toBe(`https://example.com/#${crock}`);
  });
});

describe("ECDH role symmetry and MAC anti-reflection", () => {
  it("derives symmetric directional keys and rejects reflected MAC", async () => {
    const psk = new Uint8Array(32).fill(7);
    const alice = await generateECDHKeyPair();
    const bob = await generateECDHKeyPair();

    const keysA = await deriveSessionKeys(alice.keyPair.privateKey, alice.rawPub, bob.rawPub, psk);
    const keysB = await deriveSessionKeys(bob.keyPair.privateKey, bob.rawPub, alice.rawPub, psk);

    expect(keysA.role).not.toBe(keysB.role);
    expect(keysA.sasCode).toBe(keysB.sasCode);
    expect(keysA.sessionId).toEqual(keysB.sessionId);

    const macA = await computeKeyConfirmMAC(keysA.macKey, keysA.role, keysA.pubA, keysA.pubB);
    const macB = await computeKeyConfirmMAC(keysB.macKey, keysB.role, keysB.pubA, keysB.pubB);

    expect(await verifyPeerKeyConfirmMAC(keysB.macKey, keysA.role, keysB.pubA, keysB.pubB, macA)).toBe(true);
    expect(await verifyPeerKeyConfirmMAC(keysA.macKey, keysB.role, keysA.pubA, keysA.pubB, macB)).toBe(true);
    expect(await verifyPeerKeyConfirmMAC(keysA.macKey, keysB.role, keysA.pubA, keysA.pubB, macA)).toBe(false);
  });
});

describe("SessionCipher Nonce, AAD, and Sliding Replay Window", () => {
  it("handles out-of-order frames within 64-bit window and rejects replays and AAD tampering", async () => {
    const psk = new Uint8Array(32).fill(9);
    const alice = await generateECDHKeyPair();
    const bob = await generateECDHKeyPair();

    const keysA = await deriveSessionKeys(alice.keyPair.privateKey, alice.rawPub, bob.rawPub, psk);
    const keysB = await deriveSessionKeys(bob.keyPair.privateKey, bob.rawPub, alice.rawPub, psk);

    const cipherA = new SessionCipher(keysA.sendKey, keysA.recvKey, keysA.sessionId);
    const cipherB = new SessionCipher(keysB.sendKey, keysB.recvKey, keysB.sessionId);

    const f0 = await cipherA.encryptFrame(FrameType.Text, 0, 0, ZERO_FILE_ID, new Uint8Array([1, 2, 3]));
    const f1 = await cipherA.encryptFrame(FrameType.Text, 0, 1, ZERO_FILE_ID, new Uint8Array([4, 5, 6]));
    const f2 = await cipherA.encryptFrame(FrameType.Text, 0, 2, ZERO_FILE_ID, new Uint8Array([7, 8, 9]));

    const dec2 = await cipherB.decryptFrame(f2);
    expect(dec2.plaintext).toEqual(new Uint8Array([7, 8, 9]));

    const dec0 = await cipherB.decryptFrame(f0);
    expect(dec0.plaintext).toEqual(new Uint8Array([1, 2, 3]));

    await expect(cipherB.decryptFrame(f0)).rejects.toThrow("ERR_REPLAY_DETECTED");

    const tampered = f1.slice();
    tampered[9] = 1;
    await expect(cipherB.decryptFrame(tampered)).rejects.toThrow("ERR_CRYPTO_FAILED");
  });
});

describe("EcdhHandshake replay protection", () => {
  it("ignores replayed ecdh_pub to prevent AES-GCM nonce reuse and replay window reset", async () => {
    const psk = new Uint8Array(32).fill(11);
    const alice = new EcdhHandshake(psk);
    const bob = new EcdhHandshake(psk);

    let alicePub = "";
    let bobPub = "";
    await alice.begin((p) => {
      alicePub = p;
    });
    await bob.begin((p) => {
      bobPub = p;
    });

    const aAccepted = await alice.acceptPeerPub(bobPub);
    const bAccepted = await bob.acceptPeerPub(alicePub);
    expect(aAccepted).not.toBeNull();
    expect(bAccepted).not.toBeNull();

    const aConfirm = await alice.confirmPeerMac(bAccepted!.macBase64);
    const bConfirm = await bob.confirmPeerMac(aAccepted!.macBase64);
    expect(aConfirm.ok).toBe(true);
    expect(bConfirm.ok).toBe(true);

    const cipherA = alice.getCipher()!;
    const cipherB = bob.getCipher()!;

    const payload = new Uint8Array([42, 43, 44]);
    const frame0 = await cipherA.encryptFrame(FrameType.Text, 0, 0, ZERO_FILE_ID, payload);
    expect((await cipherB.decryptFrame(frame0)).plaintext).toEqual(payload);

    const replayA = await alice.acceptPeerPub(bobPub);
    const replayB = await bob.acceptPeerPub(alicePub);
    expect(replayA).toBeNull();
    expect(replayB).toBeNull();
    expect(alice.getCipher()).toBe(cipherA);
    expect(bob.getCipher()).toBe(cipherB);

    const frame1 = await alice.getCipher()!.encryptFrame(FrameType.Text, 0, 1, ZERO_FILE_ID, payload);
    expect(frame1).not.toEqual(frame0);
    await expect(bob.getCipher()!.decryptFrame(frame0)).rejects.toThrow("ERR_REPLAY_DETECTED");
  });
});
