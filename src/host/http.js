import fsp from "node:fs/promises";
import { EditorError } from "./service.js";

export const API_PREFIX = "/sideink/api";
export const EVENTS_PATH = `${API_PREFIX}/events`;

function setCommonHeaders(response) {
  response.setHeader("cache-control", "no-store");
  response.setHeader("x-content-type-options", "nosniff");
}

function sendJson(response, status, payload) {
  if (response.writableEnded) return;
  setCommonHeaders(response);
  response.statusCode = status;
  response.setHeader("content-type", "application/json; charset=utf-8");
  response.end(JSON.stringify(payload));
}

function methodNotAllowed(response, allowed) {
  response.setHeader("allow", allowed);
  sendJson(response, 405, {
    ok: false,
    code: "method-not-allowed",
    error: `Use ${allowed}`,
  });
}

async function readJson(request, limit) {
  const essence = String(request.headers["content-type"] || "")
    .split(";", 1)[0]
    .trim()
    .toLowerCase();
  if (essence !== "application/json") {
    throw new EditorError(415, "unsupported-media-type", "content-type must be application/json");
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > limit) {
      throw new EditorError(413, "payload-too-large", "Request body is too large");
    }
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
  } catch {
    throw new EditorError(400, "bad-json", "Request body is not valid JSON");
  }
}

function requireOwner(peer) {
  if (peer?.principal.kind !== "owner") {
    throw new EditorError(403, "forbidden", "Owner access is required");
  }
}

function objectBody(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new EditorError(400, "bad-request", "Expected a JSON object");
  }
  return value;
}

function stringField(body, name, { optional = false, max = 16 * 1024 * 1024 } = {}) {
  const value = body[name];
  if (optional && value === undefined) return undefined;
  if (typeof value !== "string" || value.length > max) {
    throw new EditorError(400, "bad-request", `Field "${name}" must be a string`);
  }
  return value;
}

/**
 * The plugin-owned HTTP API. It is mounted with DSH's `auth: 'required'` and
 * additionally requires the owner principal, so a remote viewer never receives
 * local-file capabilities through this route.
 */
export function createApiHandler({ service, hub }) {
  return async function handleApi(request, response, peer) {
    try {
      requireOwner(peer);
      const url = new URL(String(request.url || "/"), "http://localhost");
      const route = url.pathname.slice(API_PREFIX.length) || "/";
      if (route === "/events") {
        if (request.method !== "GET") return methodNotAllowed(response, "GET");
        hub.attach(request, response);
        return;
      }
      if (route === "/image") {
        if (request.method !== "GET") return methodNotAllowed(response, "GET");
        const mdPath = url.searchParams.get("mdPath") || "";
        const src = url.searchParams.get("src") || "";
        const fullRes = url.searchParams.get("fullRes") === "1";
        const resolved = await service.resolveImage({ mdPath, src, fullRes });
        if (request.headers["if-none-match"] === resolved.etag) {
          response.statusCode = 304;
          response.setHeader("etag", resolved.etag);
          response.setHeader("cache-control", "private, no-cache");
          response.end();
          return;
        }
        const bytes = await fsp.readFile(resolved.file);
        response.statusCode = 200;
        response.setHeader("content-type", resolved.mimeType);
        response.setHeader("content-length", String(bytes.length));
        response.setHeader("etag", resolved.etag);
        response.setHeader("cache-control", "private, no-cache");
        response.setHeader("x-content-type-options", "nosniff");
        if (resolved.mimeType === "image/svg+xml") {
          response.setHeader("content-security-policy", "default-src 'none'; style-src 'unsafe-inline'");
        }
        response.end(bytes);
        return;
      }
      if (request.method !== "POST") return methodNotAllowed(response, "POST");
      const body = objectBody(await readJson(request, 20 * 1024 * 1024));
      let result;
      if (route === "/read") {
        result = await service.readDocument(stringField(body, "path"), {
          workspace: stringField(body, "workspace", { optional: true }),
        });
      } else if (route === "/write") {
        result = await service.writeDocument(
          stringField(body, "path"),
          stringField(body, "content"),
          {
            expectedMtimeMs:
              typeof body.expectedMtimeMs === "number" ? body.expectedMtimeMs : undefined,
            force: body.force === true,
          },
        );
      } else if (route === "/stat") {
        result = await service.statDocument(stringField(body, "path"));
      } else if (route === "/list") {
        result = await service.listFiles(
          stringField(body, "root", { optional: true }),
          {
            maxDepth: Math.max(1, Math.min(5, Number(body.maxDepth) || 4)),
            maxFiles: Math.max(1, Math.min(250, Number(body.maxFiles) || 150)),
          },
        );
      } else if (route === "/resolve") {
        result = await service.resolvePath(
          stringField(body, "path"),
          stringField(body, "root", { optional: true }),
        );
      } else if (route === "/comments") {
        result = await service.saveComments(
          stringField(body, "path"),
          Array.isArray(body.comments) ? body.comments : null,
        );
      } else if (route === "/scroll") {
        result = await service.saveScroll(
          stringField(body, "path"),
          body.topLine,
          body.scrollTop,
        );
      } else {
        sendJson(response, 404, {
          ok: false,
          code: "not-found",
          error: "Unknown SideInk API route",
        });
        return;
      }
      sendJson(response, 200, result);
    } catch (error) {
      if (error instanceof EditorError) {
        sendJson(response, error.status, {
          ok: false,
          code: error.code,
          error: error.message,
        });
        return;
      }
      sendJson(response, 500, {
        ok: false,
        code: "internal-error",
        error: error instanceof Error ? error.message : String(error),
      });
    }
  };
}
