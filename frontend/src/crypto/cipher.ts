import { AppError } from "@/errors/appError";
import { FRAME_VERSION, type FrameType } from "@/types/protocol";

const HEADER_BYTES = 30;
const AAD_BYTES = 47;

export interface DecodedFrame {
  counter: bigint;
  type: FrameType;
  flags: number;
  seq: number;
  fileId: Uint8Array;
  plaintext: Uint8Array;
}

export class SlidingReplayWindow {
  private initialized = false;
  private highest = 0n;
  private bitmap = 0n;

  canAccept(counter: bigint): boolean {
    if (!this.initialized) {
      return true;
    }
    if (counter > this.highest) {
      return true;
    }
    const diff = this.highest - counter;
    if (diff >= 64n) {
      return false;
    }
    const mask = 1n << diff;
    return (this.bitmap & mask) === 0n;
  }

  commit(counter: bigint): void {
    if (!this.initialized) {
      this.initialized = true;
      this.highest = counter;
      this.bitmap = 1n;
      return;
    }
    if (counter > this.highest) {
      const shift = counter - this.highest;
      if (shift >= 64n) {
        this.bitmap = 1n;
      } else {
        this.bitmap = ((this.bitmap << shift) | 1n) & ((1n << 64n) - 1n);
      }
      this.highest = counter;
      return;
    }
    const diff = this.highest - counter;
    if (diff < 64n) {
      this.bitmap |= 1n << diff;
    }
  }
}

export class SessionCipher {
  private sendCounter = 0n;
  private readonly replayWindow = new SlidingReplayWindow();

  constructor(
    private readonly sendKey: CryptoKey,
    private readonly recvKey: CryptoKey,
    private readonly sessionId: Uint8Array,
  ) {}

  async encryptFrame(
    type: FrameType,
    flags: number,
    seq: number,
    fileId: Uint8Array,
    plaintext: Uint8Array,
  ): Promise<Uint8Array> {
    if (fileId.length !== 16) {
      throw new AppError("ERR_CRYPTO_FAILED", false, "Invalid fileId length");
    }
    const counter = this.sendCounter;
    this.sendCounter += 1n;

    const nonce = buildNonce(counter);
    const aad = buildAAD(type, flags, this.sessionId, fileId, seq, counter);

    const encrypted = await crypto.subtle.encrypt(
      {
        name: "AES-GCM",
        iv: nonce as Uint8Array<ArrayBuffer>,
        additionalData: aad as Uint8Array<ArrayBuffer>,
      },
      this.sendKey,
      plaintext as Uint8Array<ArrayBuffer>,
    );

    const cipherBytes = new Uint8Array(encrypted);
    const out = new Uint8Array(HEADER_BYTES + cipherBytes.length);
    const view = new DataView(out.buffer);
    view.setBigUint64(0, counter, false);
    out[8] = type;
    out[9] = flags;
    view.setUint32(10, seq >>> 0, false);
    out.set(fileId, 14);
    out.set(cipherBytes, HEADER_BYTES);
    return out;
  }

  async decryptFrame(frame: Uint8Array): Promise<DecodedFrame> {
    if (frame.length < HEADER_BYTES + 16) {
      throw new AppError("ERR_CRYPTO_FAILED", true, "Frame too short");
    }

    const view = new DataView(frame.buffer, frame.byteOffset, frame.byteLength);
    const counter = view.getBigUint64(0, false);
    const type = frame[8] as FrameType;
    const flags = frame[9];
    const seq = view.getUint32(10, false);
    const fileId = frame.slice(14, 30);

    if (!this.replayWindow.canAccept(counter)) {
      throw new AppError("ERR_REPLAY_DETECTED", true);
    }

    const nonce = buildNonce(counter);
    const aad = buildAAD(type, flags, this.sessionId, fileId, seq, counter);
    const cipherBytes = frame.subarray(HEADER_BYTES);

    let decrypted: ArrayBuffer;
    try {
      decrypted = await crypto.subtle.decrypt(
        {
          name: "AES-GCM",
          iv: nonce as Uint8Array<ArrayBuffer>,
          additionalData: aad as Uint8Array<ArrayBuffer>,
        },
        this.recvKey,
        cipherBytes as Uint8Array<ArrayBuffer>,
      );
    } catch (err) {
      throw new AppError("ERR_CRYPTO_FAILED", true, err);
    }

    this.replayWindow.commit(counter);

    return {
      counter,
      type,
      flags,
      seq,
      fileId,
      plaintext: new Uint8Array(decrypted),
    };
  }
}

export function buildNonce(counter: bigint): Uint8Array {
  const nonce = new Uint8Array(12);
  const view = new DataView(nonce.buffer);
  view.setBigUint64(4, counter, false);
  return nonce;
}

export function buildAAD(
  type: number,
  flags: number,
  sessionId: Uint8Array,
  fileId: Uint8Array,
  seq: number,
  counter: bigint,
): Uint8Array {
  const aad = new Uint8Array(AAD_BYTES);
  const view = new DataView(aad.buffer);
  aad[0] = FRAME_VERSION;
  aad[1] = type;
  aad[2] = flags;
  aad.set(sessionId, 3);
  aad.set(fileId, 19);
  view.setUint32(35, seq >>> 0, false);
  view.setBigUint64(39, counter, false);
  return aad;
}

export const ZERO_FILE_ID = new Uint8Array(16);
