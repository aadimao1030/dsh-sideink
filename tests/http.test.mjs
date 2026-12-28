import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { EventHub } from "../src/host/events.js";
import { createApiHandler, API_PREFIX, EVENTS_PATH } from "../src/host/http.js";
import { EditorService } from "../src/host/service.js";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function start(peer = { principal: { kind: "owner" } }) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "dsh-mdle-http-"));
  const workspace = path.join(root, "workspace");
  await fs.mkdir(workspace, { recursive: true });
  const report = path.join(workspace, "report.md");
  await fs.writeFile(report, "# Report\n\nHello.\n", "utf8");
  const service = new EditorService({
    dataDir: path.join(root, "data"),
    legacyDataDir: "",
  });
  const hub = new EventHub();
  const api = createApiHandler({ service, hub });
  const server = http.createServer((request, response) => {
    void api(request, response, peer);
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  const base = `http://127.0.0.1:${address.port}${API_PREFIX}`;
  return {
    root,
    workspace,
    report,
    service,
    hub,
    server,
    base,
    async close() {
      hub.close();
      server.closeAllConnections?.();
      await new Promise((resolve) => server.close(resolve));
      await fs.rm(root, { recursive: true, force: true });
    },
  };
}

async function post(base, route, body, headers = { "content-type": "application/json" }) {
  return fetch(`${base}${route}`, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
}

test("HTTP API reads, writes, lists and reports structured failures", async () => {
  const app = await start();
  try {
    const read = await post(app.base, "/read", { path: app.report, workspace: app.workspace });
    assert.equal(read.status, 200);
    const doc = await read.json();
    assert.equal(doc.ok, true);
    assert.equal(doc.content, "# Report\n\nHello.\n");
    assert.equal(read.headers.get("cache-control"), "no-store");
    assert.equal(read.headers.get("x-content-type-options"), "nosniff");

    const write = await post(app.base, "/write", {
      path: app.report,
      content: "# Updated\n",
      expectedMtimeMs: doc.mtimeMs,
    });
    assert.equal(write.status, 200);
    const saved = await write.json();
    assert.equal(saved.ok, true);
    assert.equal(await fs.readFile(app.report, "utf8"), "# Updated\n");

    const list = await post(app.base, "/list", { root: app.workspace });
    assert.equal(list.status, 200);
    assert.deepEqual((await list.json()).files.map((entry) => entry.name), ["report.md"]);

    const resolved = await post(app.base, "/resolve", { path: "report.md", root: app.workspace });
    assert.equal((await resolved.json()).path, app.report);

    const comments = await post(app.base, "/comments", {
      path: app.report,
      comments: [
        {
          id: "c1",
          startLine: 1,
          endLine: 1,
          quote: "# Updated",
          text: "Nice.",
          createdAt: 1,
        },
      ],
    });
    assert.equal((await comments.json()).count, 1);
    assert.equal((await (await post(app.base, "/read", { path: app.report })).json()).comments[0].text, "Nice.");

    const scroll = await post(app.base, "/scroll", {
      path: app.report,
      topLine: 3,
      scrollTop: 44,
    });
    assert.equal((await scroll.json()).ok, true);

    const missingType = await post(app.base, "/read", { path: app.report }, {});
    assert.equal(missingType.status, 415);
    assert.equal((await missingType.json()).code, "unsupported-media-type");

    const badJson = await fetch(`${app.base}/read`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{",
    });
    assert.equal(badJson.status, 400);
    assert.equal((await badJson.json()).code, "bad-json");

    const wrongMethod = await fetch(`${app.base}/read`);
    assert.equal(wrongMethod.status, 405);
    assert.equal(wrongMethod.headers.get("allow"), "POST");

    const notMarkdown = await post(app.base, "/read", { path: path.join(app.workspace, "a.txt") });
    assert.equal(notMarkdown.status, 400);
    assert.equal((await notMarkdown.json()).code, "not-markdown");

    const unknown = await post(app.base, "/unknown", {});
    assert.equal(unknown.status, 404);
  } finally {
    await app.close();
  }
});

test("image route serves local bytes, validates type, and supports ETag revalidation", async () => {
  const app = await start();
  try {
    const bytes = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
      "base64",
    );
    await fs.writeFile(path.join(app.workspace, "pixel.png"), bytes);
    const query = new URLSearchParams({
      mdPath: app.report,
      src: "pixel.png",
      fullRes: "1",
    });
    const first = await fetch(`${app.base}/image?${query}`);
    assert.equal(first.status, 200);
    assert.equal(first.headers.get("content-type"), "image/png");
    assert.equal(first.headers.get("x-content-type-options"), "nosniff");
    assert.deepEqual(Buffer.from(await first.arrayBuffer()), bytes);
    const etag = first.headers.get("etag");
    assert.ok(etag);
    const second = await fetch(`${app.base}/image?${query}`, {
      headers: { "if-none-match": etag },
    });
    assert.equal(second.status, 304);
    assert.equal(second.headers.get("content-length"), null);

    const remoteQuery = new URLSearchParams({
      mdPath: app.report,
      src: "https://example.com/x.png",
    });
    const remote = await fetch(`${app.base}/image?${remoteQuery}`);
    assert.equal(remote.status, 400);
    assert.equal((await remote.json()).code, "not-local-image");

    const missing = await fetch(`${app.base}/image?${query.toString().replace("pixel.png", "nope.png")}`);
    assert.equal(missing.status, 404);
    assert.equal((await missing.json()).code, "image-not-found");

    const wrongMethod = await post(app.base, "/image", {});
    assert.equal(wrongMethod.status, 405);
    assert.equal(wrongMethod.headers.get("allow"), "GET");
  } finally {
    await app.close();
  }
});

test("route handler refuses non-owner peers before touching local files", async () => {
  const app = await start({ principal: { kind: "viewer" } });
  try {
    const response = await post(app.base, "/read", { path: app.report });
    assert.equal(response.status, 403);
    assert.equal((await response.json()).code, "forbidden");
  } finally {
    await app.close();
  }
});

test("SSE stream stays connected, replays recent events, and publishes to connected pages", async () => {
  const app = await start();
  const controller = new AbortController();
  try {
    app.hub.publish("open-request", {
      sessionId: "session-a",
      path: app.report,
      at: Date.now() - 1000,
    });
    const response = await fetch(`${app.base}/events`, { signal: controller.signal });
    assert.equal(response.status, 200);
    assert.match(response.headers.get("content-type"), /^text\/event-stream/);
    assert.equal(response.headers.get("cache-control"), "no-cache, no-transform");
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    const readChunk = async () => {
      let timer;
      try {
        return await Promise.race([
          reader.read(),
          new Promise((_, reject) => {
            timer = setTimeout(() => reject(new Error("SSE read timeout")), 300);
          }),
        ]);
      } finally {
        clearTimeout(timer);
      }
    };
    const readUntil = async (needle) => {
      const deadline = Date.now() + 2000;
      while (!buffer.includes(needle)) {
        if (Date.now() > deadline) throw new Error(`SSE timeout waiting for ${needle}`);
        const chunk = await readChunk();
        if (chunk.done) break;
        buffer += decoder.decode(chunk.value, { stream: true });
      }
    };
    await readUntil(": connected");
    await readUntil("event: open-request");
    assert.match(buffer, /"sessionId":"session-a"/);

    await sleep(100);
    assert.equal(app.hub.clients.size, 1, "the SSE connection is still tracked after the request body completes");

    app.hub.publish("open-request", {
      sessionId: "session-b",
      path: app.report,
      at: Date.now(),
    });
    await readUntil('"sessionId":"session-b"');
    assert.match(buffer, /id: 2\n/);

    await reader.cancel();
    controller.abort();
    await sleep(80);
    assert.equal(app.hub.clients.size, 0, "closing the response releases the stream");
  } finally {
    controller.abort();
    await app.close();
  }
});

test("the event endpoint refuses non-GET methods", async () => {
  const app = await start();
  try {
    const response = await post(app.base, "/events", {});
    assert.equal(response.status, 405);
    assert.equal(response.headers.get("allow"), "GET");
  } finally {
    await app.close();
  }
});
