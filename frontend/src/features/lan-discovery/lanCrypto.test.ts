import { describe, expect, it } from "vitest";
import {
  decryptRoomSecretFromPeer,
  encryptRoomSecretForPeer,
  generateLanKeyPair,
} from "@/features/lan-discovery/lanCrypto";

describe("LAN pairing zero-knowledge secret exchange", () => {
  it("encrypts and decrypts a 16-byte room secret between two ephemeral P-256 peers", async () => {
    const alice = await generateLanKeyPair();
    const bob = await generateLanKeyPair();
    const inviteId = "invite-test-001";
    const secret = new Uint8Array(16);
    for (let i = 0; i < 16; i++) secret[i] = i + 1;

    const sealed = await encryptRoomSecretForPeer(alice.privateKey, bob.publicKeyB64, inviteId, secret);
    const opened = await decryptRoomSecretFromPeer(
      bob.privateKey,
      alice.publicKeyB64,
      inviteId,
      sealed.ciphertext,
      sealed.iv,
    );

    expect(Array.from(opened)).toEqual(Array.from(secret));
  });

  it("rejects decryption when inviteId AAD does not match", async () => {
    const alice = await generateLanKeyPair();
    const bob = await generateLanKeyPair();
    const secret = new Uint8Array(16).fill(7);

    const sealed = await encryptRoomSecretForPeer(alice.privateKey, bob.publicKeyB64, "invite-a", secret);
    await expect(
      decryptRoomSecretFromPeer(bob.privateKey, alice.publicKeyB64, "invite-b", sealed.ciphertext, sealed.iv),
    ).rejects.toThrow();
  });
});
