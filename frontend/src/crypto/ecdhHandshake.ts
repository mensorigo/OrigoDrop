import { SessionCipher } from "@/crypto/cipher";
import { decodeBase64, encodeBase64 } from "@/crypto/crockford";
import {
  computeKeyConfirmMAC,
  deriveSessionKeys,
  generateECDHKeyPair,
  verifyPeerKeyConfirmMAC,
  type SessionKeys,
} from "@/crypto/ecdh";

export class EcdhHandshake {
  private initPromise: Promise<{ keyPair: CryptoKeyPair; rawPub: Uint8Array }> | null = null;
  private pubSent = false;
  private pendingKeys: SessionKeys | null = null;
  private deferredPeerMac: string | null = null;
  private macConfirmed = false;
  private cipher: SessionCipher | null = null;

  constructor(private readonly psk: Uint8Array) {}

  reset(): void {
    this.initPromise = null;
    this.pubSent = false;
    this.pendingKeys = null;
    this.deferredPeerMac = null;
    this.macConfirmed = false;
    this.cipher = null;
  }

  getCipher(): SessionCipher | null {
    return this.cipher;
  }

  isConfirmed(): boolean {
    return this.macConfirmed;
  }

  async begin(sendPub: (pubBase64: string) => void): Promise<void> {
    const kp = await this.getOrInitPair();
    if (!this.pubSent) {
      this.pubSent = true;
      sendPub(encodeBase64(kp.rawPub));
    }
  }

  async acceptPeerPub(pubBase64: string): Promise<{ macBase64: string; sasCode: string } | null> {
    if (this.macConfirmed || this.pendingKeys !== null) {
      return null;
    }
    const kp = await this.getOrInitPair();
    const peerPub = decodeBase64(pubBase64);
    const keys = await deriveSessionKeys(kp.keyPair.privateKey, kp.rawPub, peerPub, this.psk);
    if (this.macConfirmed || this.pendingKeys !== null) {
      return null;
    }
    this.pendingKeys = keys;
    this.cipher = new SessionCipher(keys.sendKey, keys.recvKey, keys.sessionId);
    const mac = await computeKeyConfirmMAC(keys.macKey, keys.role, keys.pubA, keys.pubB);
    return { macBase64: encodeBase64(mac), sasCode: keys.sasCode };
  }

  takeDeferredPeerMac(): string | null {
    const mac = this.deferredPeerMac;
    this.deferredPeerMac = null;
    return mac;
  }

  async confirmPeerMac(macBase64: string): Promise<{
    alreadyConfirmed: boolean;
    ok: boolean;
    keys: SessionKeys | null;
  }> {
    if (this.macConfirmed) {
      return { alreadyConfirmed: true, ok: true, keys: this.pendingKeys };
    }
    if (!this.pendingKeys) {
      this.deferredPeerMac = macBase64;
      return { alreadyConfirmed: true, ok: true, keys: null };
    }
    const peerRole = this.pendingKeys.role === "A" ? "B" : "A";
    const ok = await verifyPeerKeyConfirmMAC(
      this.pendingKeys.macKey,
      peerRole,
      this.pendingKeys.pubA,
      this.pendingKeys.pubB,
      decodeBase64(macBase64),
    );
    if (!ok) {
      return { alreadyConfirmed: false, ok: false, keys: null };
    }
    this.macConfirmed = true;
    return { alreadyConfirmed: false, ok: true, keys: this.pendingKeys };
  }

  private getOrInitPair(): Promise<{ keyPair: CryptoKeyPair; rawPub: Uint8Array }> {
    if (!this.initPromise) {
      this.initPromise = generateECDHKeyPair();
    }
    return this.initPromise;
  }
}
