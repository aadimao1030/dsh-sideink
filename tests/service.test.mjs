import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { EditorError, EditorService, StateStore, normalizePath } from "../src/host/service.js";
import { createOpenTool } from "../src/host/index.js";

async function fixture() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "dsh-mdle-test-"));
  const workspace = path.join(root, "workspace");
  const dataDir = path.join(root, "data");
  const legacyDataDir = path.join(root, "no-legacy");
  await fs.mkdir(path.join(workspace, "guides"), { recursive: true });
  const report = path.join(workspace, "report.md");
  await fs.writeFile(report, "# Report\n\nFirst paragraph.\n", "utf8");
  const service = new EditorService({ dataDir, legacyDataDir });
  return { root, workspace, dataDir, legacyDataDir, report, service };
}

test("normalizes paths and enforces the Markdown surface", async () => {
  const { root, workspace, report, service } = await fixture();
  try {
    assert.equal(normalizePath("report.md", workspace), report);
    assert.equal(normalizePath("~/placeholder.md"), path.join(os.homedir(), "placeholder.md"));
    await assert.rejects(
      () => service.readDocument(path.join(workspace, "notes.txt")),
      (error) => error instanceof EditorError && error.code === "not-markdown",
    );
    await assert.rejects(
      () => service.readDocument(path.join(workspace, "missing.md")),
      (error) => error instanceof EditorError && error.code === "file-not-found",
    );
    await assert.rejects(
      () => service.resolvePath("missing.md", workspace),
      (error) => error instanceof EditorError && error.code === "file-not-found",
    );
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("reads, persists comments and scroll, and returns canonical metadata", async () => {
  const { root, workspace, report, service } = await fixture();
  try {
    const doc = await service.readDocument(report, { workspace });
    assert.equal(doc.content, "# Report\n\nFirst paragraph.\n");
    assert.equal(doc.fileName, "report.md");
    assert.equal(doc.lineCount, 4);
    assert.deepEqual(doc.comments, []);
    assert.equal(doc.workspaceRoot, workspace);

    const comment = {
      id: "c1",
      from: 10,
      to: 25,
      startLine: 3,
      endLine: 3,
      quote: "First paragraph.",
      text: "Tighten this.",
      createdAt: 123,
    };
    await service.saveComments(report, [comment]);
    await service.saveScroll(report, 8, 100);
    const reread = await service.readDocument(report);
    assert.deepEqual(reread.comments, [comment]);
    assert.equal(reread.scroll.topLine, 8);
    assert.equal(reread.scroll.scrollTop, 100);
    assert.deepEqual(reread.recentFiles.slice(0, 1), [report]);

    await service.saveComments(report, []);
    const cleared = await service.readDocument(report);
    assert.deepEqual(cleared.comments, []);
    assert.equal(cleared.scroll.topLine, 8, "clearing comments preserves reading position");
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("writes atomically, reports conflicts, and force-saves explicitly", async () => {
  const { root, report, service } = await fixture();
  try {
    const doc = await service.readDocument(report);
    const updated = `${doc.content}\nSaved by the editor.\n`;
    const saved = await service.writeDocument(report, updated, {
      expectedMtimeMs: doc.mtimeMs,
    });
    assert.equal(saved.ok, true);
    assert.equal(await fs.readFile(report, "utf8"), updated);
    assert.equal(
      (await fs.readdir(path.dirname(report))).some((name) => name.includes(".mdeditor.")),
      false,
      "temporary save files are renamed or removed",
    );

    await fs.writeFile(report, "External edit.\n", "utf8");
    const future = new Date(Date.now() + 2000);
    await fs.utimes(report, future, future);
    const conflict = await service.writeDocument(report, updated, {
      expectedMtimeMs: doc.mtimeMs,
    });
    assert.equal(conflict.ok, false);
    assert.equal(conflict.conflict, true);
    assert.equal(conflict.diskContent, "External edit.\n");
    assert.equal(await fs.readFile(report, "utf8"), "External edit.\n");

    const forced = await service.writeDocument(report, updated, {
      expectedMtimeMs: doc.mtimeMs,
      force: true,
    });
    assert.equal(forced.ok, true);
    assert.equal(await fs.readFile(report, "utf8"), updated);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("does not conflict when only the timestamp changed and content is identical", async () => {
  const { root, report, service } = await fixture();
  try {
    const doc = await service.readDocument(report);
    const future = new Date(Date.now() + 2000);
    await fs.utimes(report, future, future);
    const saved = await service.writeDocument(report, doc.content, {
      expectedMtimeMs: doc.mtimeMs,
    });
    assert.equal(saved.ok, true);
    assert.equal(saved.conflict, undefined);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("lists workspace Markdown with bounded traversal and ignores dependencies", async () => {
  const { root, workspace, report, service } = await fixture();
  try {
    await fs.writeFile(path.join(workspace, "guides", "a.markdown"), "A\n", "utf8");
    await fs.writeFile(path.join(workspace, "guides", "b.md"), "B\n", "utf8");
    await fs.writeFile(path.join(workspace, ".hidden.md"), "hidden\n", "utf8");
    await fs.mkdir(path.join(workspace, "node_modules", "pkg"), { recursive: true });
    await fs.writeFile(path.join(workspace, "node_modules", "pkg", "ignored.md"), "no\n", "utf8");
    const result = await service.listFiles(workspace);
    const names = result.files.map((entry) => entry.name).sort();
    assert.deepEqual(names, ["a.markdown", "b.md", "report.md"]);
    assert.equal(names.includes(".hidden.md"), false);
    assert.equal(names.includes("ignored.md"), false);
    assert.equal(result.files.find((entry) => entry.path === report).relPath, "report.md");
    const limited = await service.listFiles(workspace, { maxDepth: 1, maxFiles: 1 });
    assert.equal(limited.files.length, 1);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("a large dependency-heavy workspace still surfaces its root Markdown files first", async () => {
  const { root, workspace, report, service } = await fixture();
  try {
    // Directory names sort before the root file. Depth-first traversal would
    // spend the file budget here and never reach report.md.
    for (let dir = 0; dir < 4; dir += 1) {
      const folder = path.join(workspace, `a-folder-${dir}`);
      await fs.mkdir(folder, { recursive: true });
      for (let file = 0; file < 3; file += 1) {
        await fs.writeFile(path.join(folder, `old-${file}.md`), "old\n", "utf8");
      }
    }
    // Make the root file the newest, as a freshly edited document would be.
    await fs.writeFile(report, "# Report\n\nFirst paragraph.\n", "utf8");
    const result = await service.listFiles(workspace, { maxFiles: 4 });
    assert.equal(result.files.length, 4);
    assert.ok(result.files.some((entry) => entry.path === report));
    assert.equal(result.files[0].path, report, "root files win on freshness after collection");
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("serializes concurrent state mutations without losing comments", async () => {
  const { root, workspace, service } = await fixture();
  try {
    const files = await Promise.all(
      Array.from({ length: 24 }, async (_, index) => {
        const file = path.join(workspace, `note-${index}.md`);
        await fs.writeFile(file, `# ${index}\n`, "utf8");
        return file;
      }),
    );
    await Promise.all(
      files.map((file, index) =>
        service.saveComments(file, [
          {
            id: `c${index}`,
            startLine: 1,
            endLine: 1,
            quote: "#",
            text: `comment ${index}`,
            createdAt: index,
          },
        ]),
      ),
    );
    const state = await service.store.read();
    assert.equal(Object.keys(state.commentsByPath).length, files.length);
    for (const [index, file] of files.entries()) {
      assert.equal(state.commentsByPath[file][0].text, `comment ${index}`);
    }
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("imports Antigravity state once when the DSH data directory is new", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "dsh-mdle-migrate-"));
  try {
    const legacy = path.join(root, "legacy");
    const dataDir = path.join(root, "new-data");
    await fs.mkdir(legacy, { recursive: true });
    await fs.writeFile(
      path.join(legacy, "state.json"),
      JSON.stringify({
        lastPath: "/tmp/old.md",
        recentFiles: ["/tmp/old.md"],
        commentsByPath: { "/tmp/old.md": [] },
      }),
      "utf8",
    );
    const store = new StateStore({ dataDir, legacyDataDir: legacy });
    const state = await store.read();
    assert.equal(state.lastPath, "/tmp/old.md");
    assert.deepEqual(state.scrollByPath, {});
    assert.equal(await fs.readFile(path.join(dataDir, "state.json"), "utf8") !== "", true);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("prefers the previous DSH data directory over the older Antigravity state", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "dsh-sideink-migrate-"));
  try {
    const previousDsh = path.join(root, "previous-dsh");
    const antigravity = path.join(root, "antigravity");
    const dataDir = path.join(root, "new-data");
    await fs.mkdir(previousDsh, { recursive: true });
    await fs.mkdir(antigravity, { recursive: true });
    await fs.writeFile(
      path.join(previousDsh, "state.json"),
      JSON.stringify({ lastPath: "/tmp/from-dsh.md", recentFiles: ["/tmp/from-dsh.md"] }),
      "utf8",
    );
    await fs.writeFile(
      path.join(antigravity, "state.json"),
      JSON.stringify({ lastPath: "/tmp/from-antigravity.md", recentFiles: [] }),
      "utf8",
    );
    const store = new StateStore({
      dataDir,
      legacyDshDataDir: previousDsh,
      legacyDataDir: antigravity,
    });
    const state = await store.read();
    assert.equal(state.lastPath, "/tmp/from-dsh.md");
    assert.deepEqual(state.recentFiles, ["/tmp/from-dsh.md"]);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("resolves only local supported images and rejects remote or missing sources", async () => {
  const { root, report, service } = await fixture();
  try {
    await fs.writeFile(
      path.join(path.dirname(report), "pixel.png"),
      Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
        "base64",
      ),
    );
    const resolved = await service.resolveImage({
      mdPath: report,
      src: "pixel.png",
      fullRes: true,
    });
    assert.equal(resolved.mimeType, "image/png");
    assert.equal(resolved.file, path.join(path.dirname(report), "pixel.png"));
    assert.match(resolved.etag, /^"[a-f0-9]+"$/);
    await assert.rejects(
      () => service.resolveImage({ mdPath: report, src: "https://example.com/a.png" }),
      (error) => error.code === "not-local-image",
    );
    await assert.rejects(
      () => service.resolveImage({ mdPath: report, src: "missing.png" }),
      (error) => error.code === "image-not-found",
    );
    await assert.rejects(
      () => service.resolveImage({ mdPath: report, src: "notes.txt" }),
      (error) => error.code === "unsupported-image",
    );
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("open_markdown resolves paths, clears comments, and broadcasts to its Session", async () => {
  const { root, workspace, report, service } = await fixture();
  try {
    await service.saveComments(report, [
      {
        id: "c1",
        startLine: 1,
        endLine: 1,
        quote: "# Report",
        text: "Fix",
        createdAt: 1,
      },
    ]);
    const published = [];
    const hub = {
      publish(event, data) {
        published.push({ event, data });
        return { id: 7 };
      },
    };
    const ctx = {
      get(name) {
        return name === "workingDirectory" ? { defaultDirectory: workspace } : undefined;
      },
    };
    const tool = createOpenTool(ctx, service, hub);
    const args = { path: "report.md", workspace, clearComments: true };
    const value = await tool.execute(args, {
      agent: { id: "session-xyz" },
      signal: new AbortController().signal,
    });
    assert.equal(value.ok, true);
    assert.equal(value.path, report);
    assert.equal(value.opened, true);
    assert.match(value.message, /request 7/);
    assert.equal(published.length, 1);
    assert.equal(published[0].event, "open-request");
    assert.equal(published[0].data.sessionId, "session-xyz");
    assert.equal(published[0].data.path, report);
    assert.deepEqual((await service.readDocument(report)).comments, []);
    assert.equal(tool.output.render(args, value)[0].text, value.message);

    const remembered = await tool.execute({}, {
      agent: { id: "session-xyz" },
      signal: new AbortController().signal,
    });
    assert.equal(remembered.path, report, "omitting path reopens the recent document");
    await assert.rejects(
      () => tool.execute({ path: "missing.md", workspace }, {
        agent: { id: "session-xyz" },
        signal: new AbortController().signal,
      }),
      /not found/i,
    );
    await assert.rejects(
      () => tool.execute({ path: "report.txt", workspace }, {
        agent: { id: "session-xyz" },
        signal: new AbortController().signal,
      }),
      /Only \.md/,
    );
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});
