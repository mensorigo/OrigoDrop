import { describe, expect, it, vi } from "vitest";
import { SessionCipher } from "@/crypto/cipher";
import { deriveSessionKeys, generateECDHKeyPair } from "@/crypto/ecdh";
import { StreamingSha256 } from "@/crypto/sha256";
import { FileTransferEngine } from "@/transfer/fileTransferEngine";
import type { TransportChannel } from "@/transport/channel.interface";
import { FrameType, type ChatItem, type FileChatItem } from "@/types/protocol";

function createMockChannel(
  onFrame: (frame: Uint8Array) => void,
  maxChunkBytes = 4096,
): TransportChannel {
  return {
    kind: "p2p",
    isOpen: () => true,
    maxChunkBytes: () => maxChunkBytes,
    sendFrame: async (frame) => {
      onFrame(frame);
    },
    close: () => {},
  };
}

describe("FileTransferEngine", () => {
  it("encrypts and delivers text messages across peer engines", async () => {
    const psk = new Uint8Array(32).fill(5);
    const aliceKp = await generateECDHKeyPair();
    const bobKp = await generateECDHKeyPair();
    const keysA = await deriveSessionKeys(aliceKp.keyPair.privateKey, aliceKp.rawPub, bobKp.rawPub, psk);
    const keysB = await deriveSessionKeys(bobKp.keyPair.privateKey, bobKp.rawPub, aliceKp.rawPub, psk);

    const cipherA = new SessionCipher(keysA.sendKey, keysA.recvKey, keysA.sessionId);
    const cipherB = new SessionCipher(keysB.sendKey, keysB.recvKey, keysB.sessionId);

    const aliceItems: ChatItem[] = [];
    const bobItems: ChatItem[] = [];
    const framesToBob: Uint8Array[] = [];

    const alice = new FileTransferEngine({
      getChannel: () => createMockChannel((f) => framesToBob.push(f)),
      getCipher: () => cipherA,
      acquireWakeLock: async () => {},
      releaseWakeLock: async () => {},
      onChatItemAdd: (item) => aliceItems.push(item),
      onFileItemUpdate: () => {},
      onMessagesRead: () => {},
      onTransferBytes: () => {},
      onSaveResult: () => {},
      onError: () => {},
    });

    const bob = new FileTransferEngine({
      getChannel: () => createMockChannel(() => {}),
      getCipher: () => cipherB,
      acquireWakeLock: async () => {},
      releaseWakeLock: async () => {},
      onChatItemAdd: (item) => bobItems.push(item),
      onFileItemUpdate: () => {},
      onMessagesRead: () => {},
      onTransferBytes: () => {},
      onSaveResult: () => {},
      onError: () => {},
    });

    await alice.sendText("hello origodrop");
    expect(aliceItems).toHaveLength(1);
    expect(framesToBob).toHaveLength(1);

    const decoded = await cipherB.decryptFrame(framesToBob[0]);
    await bob.handlePayloadFrame(decoded.type, decoded.seq, decoded.fileId, decoded.plaintext);

    expect(bobItems).toHaveLength(1);
    expect(bobItems[0].kind).toBe("text");
    if (bobItems[0].kind === "text") {
      expect(bobItems[0].text).toBe("hello origodrop");
    }
  });

  it("throttles progress updates, ref-counts wake lock, and completes file transfer on pinned channel", async () => {
    const psk = new Uint8Array(32).fill(6);
    const aliceKp = await generateECDHKeyPair();
    const bobKp = await generateECDHKeyPair();
    const keysA = await deriveSessionKeys(aliceKp.keyPair.privateKey, aliceKp.rawPub, bobKp.rawPub, psk);
    const keysB = await deriveSessionKeys(bobKp.keyPair.privateKey, bobKp.rawPub, aliceKp.rawPub, psk);

    const cipherA = new SessionCipher(keysA.sendKey, keysA.recvKey, keysA.sessionId);
    const cipherB = new SessionCipher(keysB.sendKey, keysB.recvKey, keysB.sessionId);

    const acquireWakeLock = vi.fn(async () => {});
    const releaseWakeLock = vi.fn(async () => {});
    const sentFrames: Uint8Array[] = [];
    const addedItems: ChatItem[] = [];
    const updates: Array<{ fileId: string; patch: Partial<FileChatItem> }> = [];
    const onTransferBytes = vi.fn();

    const engine = new FileTransferEngine({
      getChannel: () => createMockChannel((f) => sentFrames.push(f), 1024),
      getCipher: () => cipherA,
      acquireWakeLock,
      releaseWakeLock,
      onChatItemAdd: (item) => addedItems.push(item),
      onFileItemUpdate: (fileId, patch) => updates.push({ fileId, patch }),
      onMessagesRead: () => {},
      onTransferBytes,
      onSaveResult: () => {},
      onError: () => {},
    });

    const data = new Uint8Array(4096).fill(7);
    const file = new File([data], "sample.bin", { type: "application/octet-stream" });
    await engine.sendFile(file);

    expect(addedItems).toHaveLength(1);
    const fileItem = addedItems[0] as FileChatItem;
    expect(fileItem.status).toBe("offered");

    const acceptBytes = new TextEncoder().encode(JSON.stringify({ fileId: fileItem.fileId }));
    const fileIdBytes = new Uint8Array(16);
    for (let i = 0; i < 16; i++) {
      fileIdBytes[i] = parseInt(fileItem.fileId.slice(i * 2, i * 2 + 2), 16);
    }

    await engine.handlePayloadFrame(FrameType.FileAccept, 0, fileIdBytes, acceptBytes);
    await vi.waitFor(() => {
      expect(updates.some((u) => u.patch.status === "completed")).toBe(true);
    });

    expect(acquireWakeLock).toHaveBeenCalledTimes(1);
    expect(releaseWakeLock).toHaveBeenCalledTimes(1);
    expect(onTransferBytes).toHaveBeenCalledWith(4096);

    const decodedFrames = await Promise.all(sentFrames.map((f) => cipherB.decryptFrame(f)));
    expect(decodedFrames.filter((d) => d.type === FrameType.FileChunk)).toHaveLength(4);
    expect(decodedFrames.filter((d) => d.type === FrameType.FileComplete)).toHaveLength(1);
  });

  it("resumes from resumeOffset with seq starting at 0 and includes full-file SHA-256", async () => {
    const psk = new Uint8Array(32).fill(9);
    const aliceKp = await generateECDHKeyPair();
    const bobKp = await generateECDHKeyPair();
    const keysA = await deriveSessionKeys(aliceKp.keyPair.privateKey, aliceKp.rawPub, bobKp.rawPub, psk);
    const keysB = await deriveSessionKeys(bobKp.keyPair.privateKey, bobKp.rawPub, aliceKp.rawPub, psk);

    const cipherA = new SessionCipher(keysA.sendKey, keysA.recvKey, keysA.sessionId);
    const cipherB = new SessionCipher(keysB.sendKey, keysB.recvKey, keysB.sessionId);

    const sentFrames: Uint8Array[] = [];
    const addedItems: ChatItem[] = [];
    const updates: Array<{ fileId: string; patch: Partial<FileChatItem> }> = [];

    const engine = new FileTransferEngine({
      getChannel: () => createMockChannel((f) => sentFrames.push(f), 1024),
      getCipher: () => cipherA,
      acquireWakeLock: async () => {},
      releaseWakeLock: async () => {},
      onChatItemAdd: (item) => addedItems.push(item),
      onFileItemUpdate: (fileId, patch) => updates.push({ fileId, patch }),
      onMessagesRead: () => {},
      onTransferBytes: () => {},
      onSaveResult: () => {},
      onError: () => {},
    });

    const data = new Uint8Array(4096);
    for (let i = 0; i < data.length; i++) data[i] = i % 251;
    const hasher = new StreamingSha256();
    hasher.update(data);
    const expectedSha = hasher.digestHex();
    const file = new File([data], "resume.bin", { type: "application/octet-stream" });
    await engine.sendFile(file);

    const fileItem = addedItems[0] as FileChatItem;
    const fileIdBytes = new Uint8Array(16);
    for (let i = 0; i < 16; i++) {
      fileIdBytes[i] = parseInt(fileItem.fileId.slice(i * 2, i * 2 + 2), 16);
    }

    const acceptBytes = new TextEncoder().encode(
      JSON.stringify({ fileId: fileItem.fileId, resumeOffset: 2048 }),
    );
    await engine.handlePayloadFrame(FrameType.FileAccept, 0, fileIdBytes, acceptBytes);
    await vi.waitFor(() => {
      expect(updates.some((u) => u.patch.status === "completed")).toBe(true);
    });

    const decodedFrames = await Promise.all(sentFrames.map((f) => cipherB.decryptFrame(f)));
    const chunkFrames = decodedFrames.filter((d) => d.type === FrameType.FileChunk);
    expect(chunkFrames).toHaveLength(2);
    expect(chunkFrames.map((c) => c.seq)).toEqual([0, 1]);

    const completeFrame = decodedFrames.find((d) => d.type === FrameType.FileComplete);
    expect(completeFrame).toBeDefined();
    const completePayload = JSON.parse(new TextDecoder().decode(completeFrame!.plaintext));
    expect(completePayload.totalBytes).toBe(4096);
    expect(completePayload.sha256).toBe(expectedSha);
  });
});
