import { describe, expect, it } from "vitest";
import { toHex } from "@/crypto/derive";
import { StreamingSha256 } from "@/crypto/sha256";

describe("StreamingSha256", () => {
  it("matches WebCrypto SHA-256 across empty and multi-chunk inputs", async () => {
    const empty = new StreamingSha256();
    expect(empty.digestHex()).toBe(
      "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
    );

    const data = new Uint8Array(10_000);
    for (let i = 0; i < data.length; i++) {
      data[i] = (i * 31 + 7) & 0xff;
    }
    const streamed = new StreamingSha256();
    streamed.update(data.subarray(0, 17));
    streamed.update(data.subarray(17, 500));
    streamed.update(data.subarray(500, 4096));
    streamed.update(data.subarray(4096));

    const expectedBuf = await crypto.subtle.digest("SHA-256", data);
    expect(streamed.digestHex()).toBe(toHex(new Uint8Array(expectedBuf)));
  });
});
