import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";

const execFileAsync = promisify(execFile);

export const MAX_DOCUMENT_BYTES = 12 * 1024 * 1024;
export const MAX_IMAGE_BYTES = 15 * 1024 * 1024;

const MARKDOWN_RE = /\.(?:md|markdown)$/i;
const IMAGE_MIMES = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
  ".bmp": "image/bmp",
};
const IGNORED_DIRS = new Set([
  ".git",
  "node_modules",
  ".venv",
  "venv",
  "__pycache__",
  ".next",
  "dist",
  "build",
  ".cache",
  ".idea",
  ".vscode",
  ".pnpm-store",
]);

export class EditorError extends Error {
  constructor(status, code, message) {
    super(message);
    this.name = "EditorError";
    this.status = status;
    this.code = code;
  }
}

export function defaultProfileDir() {
  return (
    process.env.DSH_PROFILE_DIR ||
    path.join(
      os.homedir(),
      ".dsh",
      "profiles",
      process.env.DSH_PROFILE || "desktop",
    )
  );
}

export function defaultDataDir() {
  const profileDir = defaultProfileDir();
  return path.join(profileDir, "plugin-data", "sideink");
}

export function normalizePath(input, base = process.cwd()) {
  if (!input || typeof input !== "string") return "";
  let value = input.trim();
  if (!value) return "";
  if (value.startsWith("file://")) {
    try {
      value = fileURLToPath(value);
    } catch {
      // Leave malformed input for the caller's validation.
    }
  } else if (value === "~") {
    value = os.homedir();
  } else if (value.startsWith("~/")) {
    value = path.join(os.homedir(), value.slice(2));
  }
  if (!path.isAbsolute(value)) value = path.resolve(base, value);
  return path.resolve(value);
}

export function assertMarkdownPath(filePath) {
  if (!filePath || !MARKDOWN_RE.test(filePath)) {
    throw new EditorError(
      400,
      "not-markdown",
      `Only .md and .markdown files are supported: ${filePath || "(empty path)"}`,
    );
  }
}

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function emptyState() {
  return {
    lastPath: "",
    lastWorkspace: "",
    recentFiles: [],
    commentsByPath: {},
    scrollByPath: {},
  };
}

function normalizeState(parsed) {
  const state = emptyState();
  if (!isRecord(parsed)) return state;
  if (typeof parsed.lastPath === "string") state.lastPath = parsed.lastPath;
  if (typeof parsed.lastWorkspace === "string") {
    state.lastWorkspace = parsed.lastWorkspace;
  }
  if (Array.isArray(parsed.recentFiles)) {
    state.recentFiles = parsed.recentFiles.filter(
      (entry) => typeof entry === "string",
    );
  }
  if (isRecord(parsed.commentsByPath)) state.commentsByPath = parsed.commentsByPath;
  if (isRecord(parsed.scrollByPath)) state.scrollByPath = parsed.scrollByPath;
  return state;
}

function recordRecent(state, filePath) {
  const next = [
    filePath,
    ...state.recentFiles.filter((entry) => entry !== filePath),
  ].slice(0, 25);
  state.recentFiles = next;
  state.lastPath = filePath;
}

export class StateStore {
  constructor(options = {}) {
    const { dataDir, legacyDataDir } = options;
    this.dataDir = dataDir || defaultDataDir();
    this.statePath = path.join(this.dataDir, "state.json");
    this.imageCacheDir = path.join(this.dataDir, "imgcache");
    this.legacyDataDir = legacyDataDir === undefined
      ? path.join(os.homedir(), ".gemini", "config", "plugin-data", "md-live-editor")
      : legacyDataDir;
    const hasExplicitLegacyChoice = legacyDataDir !== undefined;
    this.legacyDshDataDir =
      options.legacyDshDataDir === undefined
        ? hasExplicitLegacyChoice
          ? ""
          : path.join(defaultProfileDir(), "plugin-data", "md-live-editor")
        : options.legacyDshDataDir;
    this.queue = Promise.resolve();
    this.checkedLegacy = false;
  }

  async initialize() {
    if (this.checkedLegacy) return;
    this.checkedLegacy = true;
    try {
      await fsp.access(this.statePath);
      return;
    } catch {
      // A fresh DSH data directory may inherit the user's Antigravity drafts and recents.
    }
    for (const legacyDir of [this.legacyDshDataDir, this.legacyDataDir]) {
      if (!legacyDir) continue;
      try {
        const legacy = normalizeState(
          JSON.parse(
            await fsp.readFile(path.join(legacyDir, "state.json"), "utf8"),
          ),
        );
        await this.write(legacy);
        return;
      } catch {
        // Try the next older state location.
      }
    }
  }

  async read() {
    await this.initialize();
    try {
      return normalizeState(
        JSON.parse(await fsp.readFile(this.statePath, "utf8")),
      );
    } catch {
      return emptyState();
    }
  }

  async write(state) {
    await fsp.mkdir(this.dataDir, { recursive: true });
    const tmp = `${this.statePath}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
    await fsp.writeFile(tmp, JSON.stringify(state, null, 2), "utf8");
    await fsp.rename(tmp, this.statePath);
  }

  /** Serialize every read-modify-write so autosave, comments and scroll cannot erase each other. */
  update(mutator) {
    const run = this.queue.then(async () => {
      const state = await this.read();
      const result = await mutator(state);
      await this.write(state);
      return result;
    });
    this.queue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }
}

async function readBoundedUtf8(filePath, stat) {
  if (stat.size > MAX_DOCUMENT_BYTES) {
    throw new EditorError(
      413,
      "document-too-large",
      `Markdown file exceeds ${Math.round(MAX_DOCUMENT_BYTES / 1024 / 1024)} MB: ${filePath}`,
    );
  }
  return fsp.readFile(filePath, "utf8");
}

async function assertMarkdownFile(filePath) {
  assertMarkdownPath(filePath);
  let stat;
  try {
    stat = await fsp.stat(filePath);
  } catch {
    throw new EditorError(404, "file-not-found", `File not found: ${filePath}`);
  }
  if (!stat.isFile()) {
    throw new EditorError(400, "not-a-file", `Not a regular file: ${filePath}`);
  }
  return stat;
}

export async function listMarkdownFiles(
  rootDir,
  maxDepth = 4,
  maxFiles = 150,
) {
  const results = [];
  if (!rootDir || !fs.existsSync(rootDir)) return results;

  // Breadth-first, collecting a directory's files before descending. A large
  // dependency tree cannot consume the whole budget before root files are seen.
  const queue = [{ dir: rootDir, depth: 0 }];
  while (queue.length > 0 && results.length < maxFiles) {
    const { dir, depth } = queue.shift();
    let entries;
    try {
      entries = await fsp.readdir(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    const childDirectories = [];
    for (const entry of entries) {
      if (results.length >= maxFiles) break;
      if (entry.name.startsWith(".")) continue;
      if (entry.isDirectory()) {
        if (depth < maxDepth && !IGNORED_DIRS.has(entry.name)) {
          childDirectories.push(path.join(dir, entry.name));
        }
      } else if (entry.isFile() && MARKDOWN_RE.test(entry.name)) {
        const full = path.join(dir, entry.name);
        try {
          const stat = await fsp.stat(full);
          results.push({
            path: full,
            name: entry.name,
            relPath: path.relative(rootDir, full),
            mtimeMs: stat.mtimeMs,
            size: stat.size,
          });
        } catch {
          // A racing deletion should not fail a whole directory listing.
        }
      }
    }
    for (const child of childDirectories) {
      queue.push({ dir: child, depth: depth + 1 });
    }
  }
  results.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return results;
}

function existingRecent(recentFiles) {
  return recentFiles.filter((entry) => {
    if (!MARKDOWN_RE.test(entry)) return false;
    try {
      return fs.statSync(entry).isFile();
    } catch {
      return false;
    }
  });
}

export class EditorService {
  constructor(options = {}) {
    this.store = new StateStore(options);
    this.dataDir = this.store.dataDir;
    this.imageCacheDir = this.store.imageCacheDir;
  }

  async readDocument(rawPath, { workspace } = {}) {
    const filePath = normalizePath(rawPath);
    const stat = await assertMarkdownFile(filePath);
    const content = await readBoundedUtf8(filePath, stat);
    const workspacePath = workspace ? normalizePath(workspace) : "";
    const state = await this.store.update((current) => {
      recordRecent(current, filePath);
      if (workspacePath) current.lastWorkspace = workspacePath;
      const comments = Array.isArray(current.commentsByPath[filePath])
        ? current.commentsByPath[filePath]
        : [];
      const scroll = current.scrollByPath[filePath] || null;
      return {
        comments,
        scroll,
        recentFiles: existingRecent(current.recentFiles),
        workspaceRoot: current.lastWorkspace,
      };
    });
    return {
      ok: true,
      path: filePath,
      fileName: path.basename(filePath),
      dir: path.dirname(filePath),
      content,
      mtimeMs: stat.mtimeMs,
      size: stat.size,
      lineCount: content.split(/\r?\n/).length,
      ...state,
    };
  }

  async rememberDocument(filePath, workspace = "") {
    const workspacePath = workspace ? normalizePath(workspace) : "";
    return this.store.update((current) => {
      recordRecent(current, filePath);
      if (workspacePath) current.lastWorkspace = workspacePath;
      return { recentFiles: existingRecent(current.recentFiles) };
    });
  }

  async writeDocument(rawPath, content, { expectedMtimeMs, force = false } = {}) {
    const filePath = normalizePath(rawPath);
    assertMarkdownPath(filePath);
    if (typeof content !== "string") {
      throw new EditorError(400, "invalid-content", "Markdown content must be a string");
    }
    if (Buffer.byteLength(content, "utf8") > MAX_DOCUMENT_BYTES) {
      throw new EditorError(413, "document-too-large", "Markdown content is too large to save");
    }
    if (!force && typeof expectedMtimeMs === "number" && fs.existsSync(filePath)) {
      const stat = await fsp.stat(filePath);
      if (Math.abs(stat.mtimeMs - expectedMtimeMs) > 50) {
        const diskContent = await fsp.readFile(filePath, "utf8");
        if (diskContent !== content) {
          return {
            ok: false,
            conflict: true,
            diskMtimeMs: stat.mtimeMs,
            diskContent,
          };
        }
      }
    }
    await fsp.mkdir(path.dirname(filePath), { recursive: true });
    const tmp = `${filePath}.mdeditor.${process.pid}.${crypto.randomBytes(5).toString("hex")}.tmp`;
    try {
      await fsp.writeFile(tmp, content, "utf8");
      await fsp.rename(tmp, filePath);
    } catch (error) {
      await fsp.rm(tmp, { force: true }).catch(() => undefined);
      throw error;
    }
    const stat = await fsp.stat(filePath);
    await this.store.update((current) => {
      recordRecent(current, filePath);
    });
    return {
      ok: true,
      path: filePath,
      mtimeMs: stat.mtimeMs,
      size: stat.size,
      lineCount: content.split(/\r?\n/).length,
    };
  }

  async statDocument(rawPath) {
    const filePath = normalizePath(rawPath);
    assertMarkdownPath(filePath);
    try {
      const stat = await fsp.stat(filePath);
      if (!stat.isFile()) throw new EditorError(400, "not-a-file", "Not a regular file");
      return { exists: true, mtimeMs: stat.mtimeMs, size: stat.size };
    } catch (error) {
      if (error instanceof EditorError) throw error;
      return { exists: false, mtimeMs: 0, size: 0 };
    }
  }

  async saveComments(rawPath, comments) {
    const filePath = normalizePath(rawPath);
    assertMarkdownPath(filePath);
    if (!Array.isArray(comments)) {
      throw new EditorError(400, "invalid-comments", "comments must be an array");
    }
    const clean = comments.slice(0, 500).map((comment) => {
      if (!isRecord(comment) || typeof comment.id !== "string") {
        throw new EditorError(400, "invalid-comments", "Each comment needs a string id");
      }
      return {
        id: comment.id.slice(0, 128),
        startLine: Number(comment.startLine) || 1,
        endLine: Number(comment.endLine) || Number(comment.startLine) || 1,
        ...(typeof comment.from === "number" ? { from: comment.from } : {}),
        ...(typeof comment.to === "number" ? { to: comment.to } : {}),
        quote: String(comment.quote || "").slice(0, 10_000),
        text: String(comment.text || "").slice(0, 10_000),
        createdAt: Number(comment.createdAt) || Date.now(),
      };
    });
    await this.store.update((current) => {
      if (clean.length === 0) delete current.commentsByPath[filePath];
      else current.commentsByPath[filePath] = clean;
    });
    return { ok: true, count: clean.length };
  }

  async saveScroll(rawPath, topLine, scrollTop) {
    const filePath = normalizePath(rawPath);
    assertMarkdownPath(filePath);
    const record = {
      topLine: Math.max(1, Math.round(Number(topLine) || 1)),
      scrollTop: Math.max(0, Math.round(Number(scrollTop) || 0)),
      updatedAt: Date.now(),
    };
    await this.store.update((current) => {
      current.scrollByPath[filePath] = record;
    });
    return { ok: true };
  }

  async listFiles(rawRoot, { maxDepth = 4, maxFiles = 150 } = {}) {
    let rootDir = rawRoot ? normalizePath(rawRoot) : "";
    if (!rootDir) {
      const current = await this.store.read();
      rootDir =
        (current.lastPath ? path.dirname(current.lastPath) : "") ||
        current.lastWorkspace ||
        process.cwd();
    }
    const files = await listMarkdownFiles(rootDir, maxDepth, maxFiles);
    const state = await this.store.update((current) => {
      current.lastWorkspace = rootDir;
      return {
        recentFiles: existingRecent(current.recentFiles).map((entry) => ({
          path: entry,
          name: path.basename(entry),
          dir: path.dirname(entry),
        })),
      };
    });
    return {
      ok: true,
      rootDir,
      files,
      recentFiles: state.recentFiles,
    };
  }

  async resolvePath(rawPath, rawRoot) {
    const root = rawRoot ? normalizePath(rawRoot) : process.cwd();
    const filePath = normalizePath(rawPath, root);
    await assertMarkdownFile(filePath);
    return { ok: true, path: filePath };
  }

  async resolveImage({ mdPath, src, fullRes = false }) {
    if (!src || /^https?:\/\//i.test(src) || /^data:/i.test(src)) {
      throw new EditorError(400, "not-local-image", "Not a local image");
    }
    let decoded = src;
    try {
      decoded = decodeURIComponent(src);
    } catch {
      // Keep the raw spelling.
    }
    let target;
    if (decoded.startsWith("file://")) {
      target = normalizePath(decoded);
    } else if (path.isAbsolute(decoded)) {
      target = path.resolve(decoded);
    } else {
      if (!mdPath) {
        throw new EditorError(400, "missing-markdown-path", "Cannot resolve a relative image without mdPath");
      }
      target = path.resolve(path.dirname(normalizePath(mdPath)), decoded);
    }
    const ext = path.extname(target).toLowerCase();
    const mime = IMAGE_MIMES[ext];
    if (!mime) {
      throw new EditorError(415, "unsupported-image", `Unsupported image type: ${src}`);
    }
    let stat;
    try {
      stat = await fsp.stat(target);
    } catch {
      throw new EditorError(404, "image-not-found", `Image not found: ${src}`);
    }
    if (!stat.isFile()) throw new EditorError(400, "not-a-file", "Image is not a regular file");
    if (stat.size > MAX_IMAGE_BYTES) {
      throw new EditorError(413, "image-too-large", "Image exceeds the 15 MB limit");
    }

    let readPath = target;
    let outMime = mime;
    let etag = `"${crypto.createHash("sha1").update(`${target}:${stat.mtimeMs}:${stat.size}`).digest("hex")}"`;
    if (
      !fullRes &&
      process.platform === "darwin" &&
      stat.size > 250 * 1024 &&
      (ext === ".png" || ext === ".jpg" || ext === ".jpeg")
    ) {
      try {
        await fsp.mkdir(this.imageCacheDir, { recursive: true });
        const hash = crypto
          .createHash("sha1")
          .update(`${target}:${stat.mtimeMs}:${stat.size}`)
          .digest("hex")
          .slice(0, 16);
        const cached = path.join(this.imageCacheDir, `${hash}.jpg`);
        if (!fs.existsSync(cached)) {
          await execFileAsync("/usr/bin/sips", [
            "-Z",
            "1600",
            "-s",
            "format",
            "jpeg",
            "-s",
            "formatOptions",
            "86",
            target,
            "--out",
            cached,
          ]);
        }
        if (fs.existsSync(cached)) {
          readPath = cached;
          outMime = "image/jpeg";
          const cachedStat = await fsp.stat(cached);
          etag = `"${hash}:${Math.round(cachedStat.mtimeMs)}"`;
        }
      } catch {
        // A missing sips or an unreadable image falls back to the original bytes.
      }
    }
    const finalStat = await fsp.stat(readPath);
    return { file: readPath, mimeType: outMime, stat: finalStat, etag };
  }
}
