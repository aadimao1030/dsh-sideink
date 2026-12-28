import fsp from "node:fs/promises";
import fs from "node:fs";
import path from "node:path";
import { EventHub } from "./events.js";
import {
  EditorError,
  EditorService,
  MAX_DOCUMENT_BYTES,
  assertMarkdownPath,
  listMarkdownFiles,
  normalizePath,
} from "./service.js";
import { API_PREFIX, EVENTS_PATH, createApiHandler } from "./http.js";

export const name = "sideink";
export const inject = ["tools"];

function stringArgument(args, key, optional = true) {
  const value = args[key];
  if (value === undefined && optional) return undefined;
  if (typeof value !== "string") throw new Error(`Argument "${key}" must be a string`);
  return value;
}

export function createOpenTool(ctx, service, hub) {
  return {
    name: "open_markdown",
    description:
      "Open a Markdown file in the SideInk right-sidebar Markdown editor. " +
      "Ordinary Markdown file links already open in this editor; call this tool only when the user explicitly asks to open the editor or switch its document. " +
      "Omit path to reopen the most recent Markdown file or the newest one in the workspace.",
    parameters: {
      type: "object",
      additionalProperties: false,
      properties: {
        path: {
          type: "string",
          description:
            "Absolute path, workspace-relative path, or file:// URI of an existing .md or .markdown file.",
        },
        workspace: {
          type: "string",
          description:
            "Directory used to resolve a relative path and to find a file when path is omitted. Defaults to the current workspace.",
        },
        clearComments: {
          type: "boolean",
          description:
            "Set true after addressing the user's comments to clear their saved highlights for this file.",
        },
      },
    },
    output: {
      schema: {
        type: "object",
        additionalProperties: false,
        required: ["ok", "path", "opened", "message"],
        properties: {
          ok: { type: "boolean" },
          path: { type: "string" },
          opened: { type: "boolean" },
          message: { type: "string" },
        },
      },
      render: (_args, value) => [
        { type: "text", text: String(value.message || `Opened ${value.path}`) },
      ],
    },
    async execute(rawArgs, exec) {
      const args =
        rawArgs !== null && typeof rawArgs === "object" && !Array.isArray(rawArgs)
          ? rawArgs
          : {};
      const workspaceArg = stringArgument(args, "workspace");
      const workspace = workspaceArg ? normalizePath(workspaceArg) : "";
      const state = await service.store.read();
      const defaultDirectory =
        ctx.get("workingDirectory")?.defaultDirectory || process.cwd();
      const baseDirectory =
        workspace || state.lastWorkspace || defaultDirectory;

      let filePath = "";
      const requested = stringArgument(args, "path");
      if (requested && requested.trim()) {
        filePath = normalizePath(requested, baseDirectory);
      } else if (
        state.lastPath &&
        /\.(?:md|markdown)$/i.test(state.lastPath) &&
        fs.existsSync(state.lastPath)
      ) {
        filePath = state.lastPath;
      } else {
        const files = await listMarkdownFiles(baseDirectory, 4, 20);
        if (files.length === 0) {
          throw new Error(`No Markdown files found under ${baseDirectory}. Pass a path explicitly.`);
        }
        filePath = files[0].path;
      }

      assertMarkdownPath(filePath);
      let stat;
      try {
        stat = await fsp.stat(filePath);
      } catch {
        throw new Error(`Markdown file not found: ${filePath}`);
      }
      if (!stat.isFile()) throw new Error(`Not a regular file: ${filePath}`);
      if (stat.size > MAX_DOCUMENT_BYTES) {
        throw new Error(`Markdown file is too large to edit: ${filePath}`);
      }
      await fsp.access(filePath, fs.constants.R_OK);

      if (args.clearComments === true) {
        await service.saveComments(filePath, []);
      }
      await service.rememberDocument(filePath, workspace);

      const sessionId = exec.agent?.id || "";
      const event = hub.publish("open-request", {
        sessionId,
        path: filePath,
        workspace,
        at: Date.now(),
      });
      const opened = Boolean(sessionId);
      return {
        ok: true,
        path: filePath,
        opened,
        message: opened
          ? `Opened ${path.basename(filePath)} in SideInk (${filePath}), request ${event.id}.`
          : `Remembered ${filePath}; open it in the DSH window to view it in SideInk.`,
      };
    },
  };
}

/**
 * Host half. Tools work in any profile with `tools`; the browser API is mounted
 * only where a web server exists, so a headless profile degrades gracefully.
 */
export function apply(ctx) {
  const service = new EditorService();
  const hub = new EventHub();

  ctx.effect(
    () => ctx.tools.register(createOpenTool(ctx, service, hub)),
    "md-live-editor: open_markdown tool",
  );
  ctx.effect(() => () => hub.close(), "md-live-editor: close event streams");

  ctx.inject(["webServer"], (webCtx) => {
    const api = createApiHandler({ service, hub });
    webCtx.effect(
      () =>
        webCtx.webServer.register({
          kind: "prefix",
          path: API_PREFIX,
          auth: "required",
          handler: api,
        }),
      `md-live-editor: ${API_PREFIX} routes`,
    );
    webCtx.effect(
      () =>
        webCtx.webServer.register({
          kind: "exact",
          path: EVENTS_PATH,
          auth: "required",
          handler: async (request, response, peer) => {
            if (request.method !== "GET") {
              response.statusCode = 405;
              response.setHeader("allow", "GET");
              response.end();
              return;
            }
            if (peer?.principal.kind !== "owner") {
              response.statusCode = 403;
              response.end();
              return;
            }
            hub.attach(request, response);
          },
        }),
      `md-live-editor: ${EVENTS_PATH}`,
    );
  });
}

export { EditorError, EditorService, EventHub };
