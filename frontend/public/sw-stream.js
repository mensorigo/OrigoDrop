const activeStreams = new Map();

self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener("message", (event) => {
  const data = event.data;
  if (!data || data.type !== "REGISTER_STREAM") {
    return;
  }
  const port = event.ports && event.ports[0];
  if (!port || !data.id) {
    return;
  }

  let controllerRef = null;
  const stream = new ReadableStream({
    start(controller) {
      controllerRef = controller;
      port.onmessage = (msgEvent) => {
        const msg = msgEvent.data;
        if (!msg) return;
        if (msg.type === "CHUNK" && msg.chunk) {
          controller.enqueue(new Uint8Array(msg.chunk));
        } else if (msg.type === "END") {
          controller.close();
          try {
            port.postMessage({ type: "DONE" });
          } catch {}
        } else if (msg.type === "ABORT") {
          activeStreams.delete(data.id);
          controller.error(new Error("aborted"));
        }
      };
    },
    cancel() {
      port.postMessage({ type: "CANCELLED" });
      port.close();
      activeStreams.delete(data.id);
    },
  });

  activeStreams.set(data.id, {
    stream,
    filename: data.filename || "download.bin",
    size: typeof data.size === "number" ? data.size : 0,
    controller: controllerRef,
  });

  port.postMessage({ type: "READY" });
});

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (!url.pathname.startsWith("/__origodrop_dl/")) {
    return;
  }
  const id = url.pathname.replace("/__origodrop_dl/", "");
  const entry = activeStreams.get(id);
  if (!entry) {
    event.respondWith(new Response("Not Found", { status: 404 }));
    return;
  }
  activeStreams.delete(id);

  const encodedName = encodeURIComponent(entry.filename);
  const headers = new Headers({
    "Content-Type": "application/octet-stream",
    "Content-Disposition": `attachment; filename="download.bin"; filename*=UTF-8''${encodedName}`,
    "X-Content-Type-Options": "nosniff",
  });
  if (entry.size > 0) {
    headers.set("Content-Length", String(entry.size));
  }

  event.respondWith(new Response(entry.stream, { status: 200, headers }));
});
