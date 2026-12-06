import { expect, test } from "@playwright/test";

test("dual-browser E2E: room creation, ECDH handshake, text chat, file transfer, and seamless refresh", async ({
  browser,
}) => {
  const hostContext = await browser.newContext({
    locale: "en-US",
    reducedMotion: "reduce",
    acceptDownloads: true,
  });
  const guestContext = await browser.newContext({
    locale: "en-US",
    reducedMotion: "reduce",
    acceptDownloads: true,
  });

  const hostPage = await hostContext.newPage();
  const guestPage = await guestContext.newPage();
  await guestPage.addInitScript(() => {
    delete (window as unknown as Record<string, unknown>).showSaveFilePicker;
  });

  try {
    await hostPage.goto("/");
    await hostPage.getByRole("button", { name: /create encrypted room/i }).click();

    const shareUrlLocator = hostPage.locator("span.font-mono", { hasText: "#" }).first();
    await expect(shareUrlLocator).toBeVisible();
    const shareUrl = (await shareUrlLocator.textContent())?.trim() ?? "";
    expect(shareUrl).toContain("#");

    await guestPage.goto(shareUrl);

    const hostComposer = hostPage.locator("textarea").first();
    const guestComposer = guestPage.locator("textarea").first();
    await expect(hostComposer).toBeVisible();
    await expect(guestComposer).toBeVisible();

    await hostComposer.fill("hello-from-host-e2e");
    await hostComposer.press("Enter");
    await expect(guestPage.getByText("hello-from-host-e2e")).toBeVisible();

    await guestComposer.fill("reply-from-guest-e2e");
    await guestComposer.press("Enter");
    await expect(hostPage.getByText("reply-from-guest-e2e")).toBeVisible();

    const filePayload = Buffer.alloc(128 * 1024, 0x5a);
    const hostFileInput = hostPage.locator('input[type="file"]').last();
    await hostFileInput.setInputFiles({
      name: "e2e-sample.bin",
      mimeType: "application/octet-stream",
      buffer: filePayload,
    });
    await hostPage.locator('button[type="submit"]').click();

    await expect(guestPage.getByText("e2e-sample.bin")).toBeVisible();
    const downloadBtn = guestPage.getByRole("button", { name: /accept & save|save/i }).first();
    await expect(downloadBtn).toBeVisible();
    await downloadBtn.click();
    await expect(hostPage.getByText("Completed").first()).toBeVisible();
    await expect(guestPage.getByText("Completed").first()).toBeVisible();

    await guestPage.reload();
    await expect(guestPage.locator("textarea").first()).toBeVisible();
    await expect(guestPage.getByText("hello-from-host-e2e")).toBeVisible();
    await expect(guestPage.getByText("reply-from-guest-e2e")).toBeVisible();

    await guestPage.locator("textarea").first().fill("after-refresh-e2e");
    await guestPage.locator("textarea").first().press("Enter");
    await expect(hostPage.getByText("after-refresh-e2e")).toBeVisible();
  } finally {
    await hostContext.close();
    await guestContext.close();
  }
});
