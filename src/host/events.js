/** Small in-process SSE hub for opening a resource tab from a Host tool call. */

const REPLAY_WINDOW_MS = 120_000;
const MAX_BUFFERED_EVENTS = 100;

export class EventHub {
  constructor() {
    this.sequence = 0;
    this.buffer = [];
    this.clients = new Set();
  }

  publish(event, data) {
    const entry = {
      id: ++this.sequence,
      event,
      data,
      at: Date.now(),
    };
    this.buffer.push(entry);
    if (this.buffer.length > MAX_BUFFERED_EVENTS) this.buffer.shift();
    for (const client of this.clients) client.send(entry);
    return entry;
  }

  attach(request, response) {
    response.statusCode = 200;
    response.setHeader("content-type", "text/event-stream; charset=utf-8");
    response.setHeader("cache-control", "no-cache, no-transform");
    response.setHeader("connection", "keep-alive");
    response.setHeader("x-accel-buffering", "no");
    response.write(": connected\n\n");

    const lastSeen = Number(request.headers["last-event-id"] || 0);
    const cutoff = Date.now() - REPLAY_WINDOW_MS;
    for (const entry of this.buffer) {
      if (entry.at >= cutoff && entry.id > lastSeen) this.write(response, entry);
    }

    const client = {
      send: (entry) => this.write(response, entry),
      end: () => response.end(),
    };
    this.clients.add(client);
    const heartbeat = setInterval(() => {
      if (!response.writableEnded) response.write(": ping\n\n");
    }, 15_000);
    heartbeat.unref?.();

    const cleanup = () => {
      clearInterval(heartbeat);
      this.clients.delete(client);
    };
    response.on("close", cleanup);
  }

  write(response, entry) {
    if (response.writableEnded) return;
    const payload = JSON.stringify(entry.data);
    response.write(`id: ${entry.id}\nevent: ${entry.event}\ndata: ${payload}\n\n`);
  }

  close() {
    for (const client of this.clients) {
      try {
        client.end();
      } catch {
        // The socket may already be gone.
      }
    }
    this.clients.clear();
    this.buffer.length = 0;
  }
}
