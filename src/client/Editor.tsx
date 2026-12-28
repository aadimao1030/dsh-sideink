import { useEffect, useRef, useState } from "react";
import type { KeyboardEvent as ReactKeyboardEvent } from "react";
import { EditorState } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import {
  defaultKeymap,
  history,
  historyKeymap,
  indentWithTab,
} from "@codemirror/commands";
import { searchKeymap } from "@codemirror/search";
import { editorApi } from "./api";
import {
  ArrowRightIcon,
  CloseIcon,
  CommentIcon,
  FileTextIcon,
  FolderIcon,
  MarkdownMark,
  OutlineIcon,
} from "./icons";
import { translator, zh } from "./locales";
import {
  buildOutline,
  fileNameOf,
  formatCommentsForComposer,
  hydrateCommentOffsets,
  markdownFileAddress,
  parseMarkdownAddress,
} from "./markdown";
import {
  createLivePreviewExtension,
  setCommentRanges,
  setPendingSelection,
} from "./livePreview";
import type {
  CommentDraft,
  ListedFile,
  LoadedDocument,
  OutlineHeading,
  ScrollRecord,
} from "./types";

type SaveStatus = "saved" | "dirty" | "saving" | "error";
type Translate = (key: string) => string;

interface FileMeta {
  path: string;
  fileName: string;
  dir: string;
  lineCount: number;
  size: number;
}

interface CommentTarget {
  from: number;
  to: number;
  startLine: number;
  endLine: number;
  quote: string;
}

interface PillState {
  x: number;
  y: number;
  anchorX: number;
  anchorY: number;
  target: CommentTarget;
}

interface ComposerState extends CommentTarget {
  x: number;
  y: number;
  editId?: string;
  initialText: string;
}

interface LightboxState {
  src: string;
  alt: string;
  uri: string;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function clamp(value: number, low: number, high: number): number {
  return Math.max(low, Math.min(high, value));
}

function FilePicker({
  currentPath,
  cwd,
  t,
  onOpen,
  onClose,
}: {
  currentPath?: string;
  cwd?: string;
  t: Translate;
  onOpen: (path: string) => void;
  onClose: () => void;
}) {
  const [files, setFiles] = useState<ListedFile[]>([]);
  const [recent, setRecent] = useState<ListedFile[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [filter, setFilter] = useState("");
  const [customPath, setCustomPath] = useState(currentPath || "");
  const [busy, setBusy] = useState(false);
  const searchRef = useRef<HTMLInputElement | null>(null);
  const dialogRef = useRef<HTMLDialogElement | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) dialog.showModal();
    return () => {
      if (dialog?.open) dialog.close();
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError("");
    editorApi
      .list(cwd)
      .then((result) => {
        if (cancelled) return;
        setRecent(result.recentFiles || []);
        setFiles(result.files || []);
      })
      .catch((reason) => {
        if (!cancelled) setError(errorMessage(reason));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [cwd]);

  useEffect(() => {
    setCustomPath(currentPath || "");
  }, [currentPath]);

  const seen = new Set<string>();
  const combined: Array<{ path: string; name: string; sub: string }> = [];
  for (const item of recent) {
    if (!item.path || seen.has(item.path)) continue;
    seen.add(item.path);
    combined.push({
      path: item.path,
      name: `★ ${item.name}`,
      sub: item.dir || item.path,
    });
  }
  for (const item of files) {
    if (!item.path || seen.has(item.path)) continue;
    seen.add(item.path);
    combined.push({
      path: item.path,
      name: item.name,
      sub: item.relPath || item.path,
    });
  }
  const query = filter.trim().toLowerCase();
  const filtered = combined.filter(
    (item) =>
      !query ||
      item.name.toLowerCase().includes(query) ||
      item.sub.toLowerCase().includes(query),
  );

  async function openCustom() {
    const value = customPath.trim();
    if (!value || busy) return;
    setBusy(true);
    setError("");
    try {
      const resolved = await editorApi.resolvePath(value, cwd);
      onOpen(resolved.path);
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setBusy(false);
    }
  }

  return (
    <dialog
      ref={dialogRef}
      className="mdle-picker-dialog"
      aria-label={t("picker.title")}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="mdle-modal">
        <div className="mdle-modal-header">
          <span>{t("picker.title")}</span>
          <button
            type="button"
            className="mdle-btn ghost"
            aria-label={t("picker.close")}
            title={t("picker.close")}
            onClick={onClose}
          >
            <CloseIcon />
          </button>
        </div>
        <div className="mdle-modal-body">
          <form
            className="mdle-path-row"
            onSubmit={(event) => {
              event.preventDefault();
              void openCustom();
            }}
          >
            <input
              className="mdle-input"
              value={customPath}
              onChange={(event) => setCustomPath(event.target.value)}
              placeholder={t("picker.pathPlaceholder")}
              aria-label={t("picker.pathPlaceholder")}
              spellCheck={false}
              autoComplete="off"
            />
            <button
              type="submit"
              className="mdle-btn primary"
              disabled={busy || !customPath.trim()}
            >
              {t("picker.open")}
            </button>
          </form>
          <input
            ref={searchRef}
            className="mdle-input"
            value={filter}
            onChange={(event) => setFilter(event.target.value)}
            placeholder={t("picker.search")}
            aria-label={t("picker.search")}
            spellCheck={false}
            autoComplete="off"
            autoFocus
          />
          {error ? <div className="mdle-file-empty">{error}</div> : null}
          <div className="mdle-file-list">
            {loading ? (
              <div className="mdle-file-empty">{t("picker.loading")}</div>
            ) : filtered.length === 0 ? (
              <div className="mdle-file-empty">{t("picker.empty")}</div>
            ) : (
              filtered.map((item) => (
                <button
                  type="button"
                  key={item.path}
                  className={`mdle-file-item ${item.path === currentPath ? "current" : ""}`}
                  onClick={() => onOpen(item.path)}
                >
                  <span className="mdle-file-name">{item.name}</span>
                  <span className="mdle-file-path" title={item.path}>
                    {item.sub}
                  </span>
                </button>
              ))
            )}
          </div>
        </div>
      </div>
    </dialog>
  );
}

function ImageLightbox({
  image,
  t,
  onClose,
}: {
  image: LightboxState;
  t: Translate;
  onClose: () => void;
}) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef({ startX: 0, startY: 0, baseX: 0, baseY: 0 });
  const [transform, setTransform] = useState({ scale: 1, x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) dialog.showModal();
    return () => {
      if (dialog?.open) dialog.close();
    };
  }, [image.uri]);

  useEffect(() => {
    setTransform({ scale: 1, x: 0, y: 0 });
    setDragging(false);
  }, [image.uri]);

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const raw =
        event.deltaMode === 1
          ? event.deltaY * 16
          : event.deltaMode === 2
            ? event.deltaY * 100
            : event.deltaY;
      if (Math.abs(raw) < 0.5) return;
      const clamped = clamp(raw, -60, 60);
      const sensitivity = event.ctrlKey ? 0.004 : 0.0016;
      const factor = Math.exp(-clamped * sensitivity);
      setTransform((previous) => {
        const scale = clamp(previous.scale * factor, 0.5, 4.5);
        return scale <= 1
          ? { scale, x: 0, y: 0 }
          : { ...previous, scale };
      });
    };
    stage.addEventListener("wheel", onWheel, { passive: false });
    return () => stage.removeEventListener("wheel", onWheel);
  }, []);

  useEffect(() => {
    if (!dragging) return;
    const onMove = (event: MouseEvent) => {
      setTransform((previous) => ({
        ...previous,
        x: event.clientX - dragRef.current.startX + dragRef.current.baseX,
        y: event.clientY - dragRef.current.startY + dragRef.current.baseY,
      }));
    };
    const onUp = () => setDragging(false);
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    return () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
  }, [dragging]);

  function zoomBy(factor: number) {
    setTransform((previous) => {
      const scale = clamp(previous.scale * factor, 0.5, 4.5);
      return scale <= 1 ? { scale, x: 0, y: 0 } : { ...previous, scale };
    });
  }

  function resetZoom() {
    setDragging(false);
    setTransform({ scale: 1, x: 0, y: 0 });
  }

  return (
    <dialog
      ref={dialogRef}
      className="mdle-lightbox-dialog"
      aria-label={image.alt || t("lightbox.label")}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <button
        type="button"
        className="mdle-lightbox-close"
        aria-label={t("lightbox.close")}
        title={t("lightbox.close")}
        onClick={onClose}
      >
        <CloseIcon />
      </button>
      <div className="mdle-lightbox-controls" role="group" aria-label={t("lightbox.label")}>
        <button
          type="button"
          className="mdle-lightbox-control"
          aria-label={t("lightbox.zoomOut")}
          title={t("lightbox.zoomOut")}
          disabled={transform.scale <= 0.5}
          onClick={() => zoomBy(0.8)}
        >
          −
        </button>
        <button
          type="button"
          className="mdle-lightbox-control"
          aria-label={t("lightbox.resetZoom")}
          title={t("lightbox.resetZoom")}
          onClick={resetZoom}
        >
          {Math.round(transform.scale * 100)}%
        </button>
        <button
          type="button"
          className="mdle-lightbox-control"
          aria-label={t("lightbox.zoomIn")}
          title={t("lightbox.zoomIn")}
          disabled={transform.scale >= 4.5}
          onClick={() => zoomBy(1.25)}
        >
          +
        </button>
      </div>
      <div
        ref={stageRef}
        className={`mdle-lightbox-stage ${dragging ? "panning" : ""}`}
        onMouseDown={(event) => {
          if (event.target === event.currentTarget) onClose();
        }}
      >
        <img
          className="mdle-lightbox-image"
          src={image.uri}
          alt={image.alt}
          draggable={false}
          style={{
            transform: `translate(${transform.x}px, ${transform.y}px) scale(${transform.scale})`,
            cursor: transform.scale > 1 ? (dragging ? "grabbing" : "grab") : "zoom-in",
          }}
          onMouseDown={(event) => {
            event.preventDefault();
            event.stopPropagation();
            if (transform.scale <= 1) return;
            dragRef.current = {
              startX: event.clientX,
              startY: event.clientY,
              baseX: transform.x,
              baseY: transform.y,
            };
            setDragging(true);
          }}
          onDoubleClick={(event) => {
            event.preventDefault();
            event.stopPropagation();
            setDragging(false);
            setTransform((previous) =>
              previous.scale > 1.05
                ? { scale: 1, x: 0, y: 0 }
                : { scale: 2, x: 0, y: 0 },
            );
          }}
        />
        <div className="mdle-lightbox-caption">
          {image.alt ? `${image.alt} · ` : ""}
          {t("lightbox.caption")}
        </div>
      </div>
    </dialog>
  );
}

/**
 * Native right-sidebar tab body. DSH owns the tab, its lifecycle and input
 * actions; this component owns one document's editor surface and draft comments.
 */
export function EditorBody(props: any) {
  const {
    t,
    useTabInfo,
    useSession,
    useInput,
    inputActions,
    sessionId,
  } = props;
  const tr: Translate = typeof t === "function" ? t : translator(zh);
  const info = useTabInfo();
  const tab = info.tab;
  const resource = parseMarkdownAddress(tab.contentId);
  const path = resource?.path || null;
  const remoteHost = resource?.remoteHost || "";
  const cwd = useSession((session: any) => session?.cwd) as string | undefined;
  const draft = useInput((input: any) => input?.draft ?? "") as string;

  const rootRef = useRef<HTMLDivElement | null>(null);
  const surfaceRef = useRef<HTMLDivElement | null>(null);
  const cmHostRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<EditorView | null>(null);
  const pathRef = useRef<string | null>(path);
  const cwdRef = useRef<string | undefined>(cwd);
  const mtimeRef = useRef(0);
  const contentRef = useRef("");
  const commentsRef = useRef<CommentDraft[]>([]);
  const editRevRef = useRef(0);
  const savedRevRef = useRef(0);
  const savingRef = useRef(false);
  const saveAgainRef = useRef(false);
  const pendingForceRef = useRef(false);
  const autosaveTimerRef = useRef<number | null>(null);
  const outlineTimerRef = useRef<number | null>(null);
  const commentsTimerRef = useRef<number | null>(null);
  const scrollTimerRef = useRef<number | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const restoreScrollRef = useRef<ScrollRecord | null>(null);
  const suppressScrollSaveRef = useRef(false);
  const loadSeqRef = useRef(0);
  const composerInputRef = useRef<HTMLTextAreaElement | null>(null);
  const activeRef = useRef<any>({});
  const actionsRef = useRef<any>({});

  const [loading, setLoading] = useState(Boolean(path));
  const [loadError, setLoadError] = useState<string | null>(null);
  const [meta, setMeta] = useState<FileMeta | null>(null);
  const [docEpoch, setDocEpoch] = useState(0);
  const [saveStatus, setSaveStatus] = useState<SaveStatus>("saved");
  const [conflict, setConflict] = useState(false);
  const [comments, setComments] = useState<CommentDraft[]>([]);
  const [outline, setOutline] = useState<OutlineHeading[]>([]);
  const [outlineOpen, setOutlineOpen] = useState(false);
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [handedOff, setHandedOff] = useState(false);
  const [confirmClearComments, setConfirmClearComments] = useState(false);
  const [commentsSaveFailed, setCommentsSaveFailed] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [welcomeRecent, setWelcomeRecent] = useState<ListedFile[]>([]);
  const [welcomeLoading, setWelcomeLoading] = useState(false);
  const [pill, setPill] = useState<PillState | null>(null);
  const [composer, setComposer] = useState<ComposerState | null>(null);
  const [viewer, setViewer] = useState<{ id: string; x: number; y: number } | null>(null);
  const [lightbox, setLightbox] = useState<LightboxState | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  pathRef.current = path;
  cwdRef.current = cwd;

  function showToast(message: string) {
    setToast(message);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 2800);
  }

  function scheduleAutosave() {
    if (autosaveTimerRef.current) window.clearTimeout(autosaveTimerRef.current);
    autosaveTimerRef.current = window.setTimeout(() => {
      autosaveTimerRef.current = null;
      void actionsRef.current.saveNow(false);
    }, 700);
  }

  function scheduleOutlineUpdate() {
    if (outlineTimerRef.current) window.clearTimeout(outlineTimerRef.current);
    outlineTimerRef.current = window.setTimeout(() => {
      outlineTimerRef.current = null;
      setOutline(buildOutline(contentRef.current));
    }, 240);
  }

  function queuePersistComments(delay = 180) {
    if (commentsTimerRef.current) window.clearTimeout(commentsTimerRef.current);
    commentsTimerRef.current = window.setTimeout(() => {
      commentsTimerRef.current = null;
      void persistCommentsNow(false);
    }, delay);
  }

  async function persistCommentsNow(keepalive = false) {
    const target = pathRef.current;
    if (!target) return;
    try {
      await editorApi.saveComments(target, commentsRef.current, keepalive);
      setCommentsSaveFailed(false);
    } catch {
      setCommentsSaveFailed(true);
      showToast(tr("comments.saveFailed"));
    }
  }

  function commitComments(
    next: CommentDraft[],
    { decorate = true, persistDelay = 160 }: { decorate?: boolean; persistDelay?: number } = {},
  ) {
    commentsRef.current = next;
    setComments(next);
    setHandedOff(false);
    setConfirmClearComments(false);
    if (decorate && viewRef.current) {
      viewRef.current.dispatch({ effects: setCommentRanges.of(next) });
    }
    if (persistDelay >= 0) queuePersistComments(persistDelay);
  }

  function captureScroll(): { topLine: number; scrollTop: number } | null {
    const view = viewRef.current;
    if (!view || suppressScrollSaveRef.current) return null;
    const scrollTop = Math.max(0, Math.round(view.scrollDOM.scrollTop));
    let topLine = 1;
    try {
      const block = view.lineBlockAtHeight(scrollTop + 4);
      topLine = view.state.doc.lineAt(block.from).number;
    } catch {
      topLine = 1;
    }
    return { topLine, scrollTop };
  }

  function scheduleScrollSave() {
    if (scrollTimerRef.current) window.clearTimeout(scrollTimerRef.current);
    scrollTimerRef.current = window.setTimeout(() => {
      scrollTimerRef.current = null;
      flushScrollSave();
    }, 450);
  }

  function flushScrollSave() {
    if (scrollTimerRef.current) {
      window.clearTimeout(scrollTimerRef.current);
      scrollTimerRef.current = null;
    }
    const target = pathRef.current;
    const record = captureScroll();
    if (!target || !record) return;
    void editorApi.saveScroll(target, record.topLine, record.scrollTop).catch(() => undefined);
  }

  function restoreScroll(record: ScrollRecord | null) {
    const view = viewRef.current;
    if (!view || !record) return;
    const topLine = Math.max(1, Number(record.topLine) || 1);
    const top = Math.max(0, Number(record.scrollTop) || 0);
    if (topLine <= 1 && top <= 10) return;
    suppressScrollSaveRef.current = true;
    const jump = () => {
      const current = viewRef.current;
      if (!current) return;
      const line = Math.max(1, Math.min(topLine, current.state.doc.lines));
      try {
        current.dispatch({
          effects: EditorView.scrollIntoView(current.state.doc.line(line).from, {
            y: "start",
            yMargin: 12,
          }),
        });
        if (line === 1 && top > 0) current.scrollDOM.scrollTop = top;
      } catch {
        current.scrollDOM.scrollTop = top;
      }
    };
    window.requestAnimationFrame(jump);
    window.setTimeout(jump, 260);
    window.setTimeout(jump, 700);
    window.setTimeout(() => {
      suppressScrollSaveRef.current = false;
    }, 800);
  }

  function applyLoadedDocument(doc: LoadedDocument) {
    pathRef.current = doc.path;
    mtimeRef.current = doc.mtimeMs;
    contentRef.current = doc.content.replace(/\r\n/g, "\n");
    editRevRef.current = 0;
    savedRevRef.current = 0;
    setConflict(false);
    setSaveStatus("saved");
    setMeta({
      path: doc.path,
      fileName: doc.fileName,
      dir: doc.dir,
      lineCount: doc.lineCount,
      size: doc.size,
    });
    const hydrated = hydrateCommentOffsets(doc.comments, contentRef.current);
    commentsRef.current = hydrated;
    setComments(hydrated);
    setCommentsSaveFailed(false);
    setHandedOff(false);
    setConfirmClearComments(false);
    restoreScrollRef.current = doc.scroll || null;
    setOutline(buildOutline(contentRef.current));
    setLoading(false);
    setLoadError(null);
    setDocEpoch((epoch) => epoch + 1);
  }

  async function requestReload(clearComments = false, quiet = false) {
    const target = pathRef.current;
    if (!target) return;
    const requestId = ++loadSeqRef.current;
    if (!quiet) {
      setLoading(true);
      setLoadError(null);
    }
    try {
      if (clearComments) {
        await editorApi.saveComments(target, []);
        commentsRef.current = [];
        setComments([]);
      }
      const doc = await editorApi.read(target, cwdRef.current);
      if (requestId !== loadSeqRef.current) return;
      applyLoadedDocument(doc);
      if (quiet) showToast(tr("document.externalUpdated"));
    } catch (reason) {
      if (requestId !== loadSeqRef.current) return;
      if (quiet) showToast(`${tr("document.loadFailed")}：${errorMessage(reason)}`);
      else {
        setLoading(false);
        setLoadError(errorMessage(reason));
      }
    }
  }

  async function saveNow(force = false, keepalive = false): Promise<boolean> {
    const target = pathRef.current;
    if (!target) return false;
    if (savingRef.current) {
      saveAgainRef.current = true;
      pendingForceRef.current = pendingForceRef.current || force;
      return false;
    }
    if (!force && editRevRef.current === savedRevRef.current) return true;
    if (autosaveTimerRef.current) {
      window.clearTimeout(autosaveTimerRef.current);
      autosaveTimerRef.current = null;
    }
    const revision = editRevRef.current;
    const text = contentRef.current;
    savingRef.current = true;
    setSaveStatus("saving");
    try {
      const result = await editorApi.write(
        target,
        text,
        mtimeRef.current,
        force,
        keepalive,
      );
      if (result.conflict) {
        setConflict(true);
        setSaveStatus("dirty");
        return false;
      }
      if (result.ok) {
        mtimeRef.current = result.mtimeMs || mtimeRef.current;
        if (revision > savedRevRef.current) savedRevRef.current = revision;
        if (editRevRef.current === savedRevRef.current) {
          setConflict(false);
          setSaveStatus("saved");
        } else {
          setSaveStatus("dirty");
          scheduleAutosave();
        }
        return true;
      }
      setSaveStatus("error");
      showToast(tr("save.failed"));
      return false;
    } catch (reason) {
      setSaveStatus("error");
      showToast(`${tr("save.failed")}：${errorMessage(reason)}`);
      return false;
    } finally {
      savingRef.current = false;
      if (saveAgainRef.current) {
        const nextForce = pendingForceRef.current;
        saveAgainRef.current = false;
        pendingForceRef.current = false;
        window.setTimeout(() => void actionsRef.current.saveNow(nextForce), 0);
      }
    }
  }

  function handleDocChange(update: any) {
    contentRef.current = update.state.doc.toString();
    editRevRef.current += 1;
    setSaveStatus("dirty");
    scheduleAutosave();
    scheduleOutlineUpdate();
    if (commentsRef.current.length > 0) {
      let changed = false;
      const mapped = commentsRef.current.map((comment) => {
        const from = update.changes.mapPos(comment.from, 1);
        const to = Math.max(from, update.changes.mapPos(comment.to, -1));
        const startLine = update.state.doc.lineAt(from).number;
        const endLine = update.state.doc.lineAt(to).number;
        if (
          from !== comment.from ||
          to !== comment.to ||
          startLine !== comment.startLine ||
          endLine !== comment.endLine
        ) {
          changed = true;
          return { ...comment, from, to, startLine, endLine };
        }
        return comment;
      });
      if (changed) commitComments(mapped, { decorate: false, persistDelay: 260 });
    }
  }

  function surfaceRect(): DOMRect | null {
    return surfaceRef.current?.getBoundingClientRect() || null;
  }

  function openLightbox(src: string, alt: string, currentUri = "") {
    const target = pathRef.current;
    if (!target) return;
    setLightbox({
      src,
      alt,
      uri: /^https?:\/\/|^data:/i.test(src)
        ? currentUri || src
        : editorApi.imageUrl(target, src, true),
    });
  }

  function closeComposer() {
    setComposer(null);
    viewRef.current?.dispatch({ effects: setPendingSelection.of(null) });
  }

  function dismissComposerIfEmpty() {
    const value = composerInputRef.current?.value ?? composer?.initialText ?? "";
    if (value.trim().length > 0) return;
    closeComposer();
  }

  function openComposer(
    target: CommentTarget,
    options: { editId?: string; initialText?: string; anchorX: number; anchorY: number },
  ) {
    setPill(null);
    setViewer(null);
    viewRef.current?.dispatch({
      effects: setPendingSelection.of({ from: target.from, to: target.to }),
    });
    const surface = surfaceRef.current;
    const width = Math.min(320, Math.max(220, (surface?.clientWidth || 380) - 20));
    const height = 136;
    const left = clamp(options.anchorX - 24, 9, Math.max(9, (surface?.clientWidth || 380) - width - 9));
    let top = options.anchorY + 8;
    if (surface && top + height > surface.clientHeight - 16) {
      top = Math.max(46, options.anchorY - height - 10);
    }
    setComposer({
      ...target,
      editId: options.editId,
      initialText: options.initialText || "",
      x: left,
      y: Math.max(8, top),
    });
  }

  function hidePill() {
    setPill(null);
  }

  function checkSelection() {
    const view = viewRef.current;
    if (!view || activeRef.current.composer) return;
    const selection = view.state.selection.main;
    if (selection.empty) {
      setPill(null);
      return;
    }
    const quote = view.state.doc.sliceString(selection.from, selection.to).trim();
    if (!quote) {
      setPill(null);
      return;
    }
    const surface = surfaceRef.current;
    if (!surface) return;
    const rect = surface.getBoundingClientRect();
    let x: number | undefined;
    let y: number | undefined;
    const domSelection = window.getSelection();
    if (
      domSelection &&
      domSelection.rangeCount > 0 &&
      domSelection.toString().trim().length > 0 &&
      domSelection.anchorNode &&
      surface.contains(domSelection.anchorNode)
    ) {
      const clientRects = Array.from(domSelection.getRangeAt(0).getClientRects()).filter(
        (item) => item.width > 0 && item.height > 0,
      );
      const last = clientRects[clientRects.length - 1];
      if (last) {
        x = last.right - rect.left;
        y = last.bottom - rect.top;
      }
    }
    if (x === undefined || y === undefined) {
      const coords = view.coordsAtPos(selection.to);
      if (!coords) return;
      x = coords.right - rect.left;
      y = coords.bottom - rect.top;
    }
    const left = clamp(x + 6, 8, Math.max(8, surface.clientWidth - 106));
    let top = y + 6;
    if (top + 34 > surface.clientHeight - 8) top = Math.max(46, y - 38);
    setPill({
      x: left,
      y: Math.max(8, top),
      anchorX: x,
      anchorY: y,
      target: {
        from: selection.from,
        to: selection.to,
        startLine: view.state.doc.lineAt(selection.from).number,
        endLine: view.state.doc.lineAt(selection.to).number,
        quote,
      },
    });
  }

  function openComposerForSelection(view: EditorView) {
    const selection = view.state.selection.main;
    if (selection.empty) return false;
    const quote = view.state.doc.sliceString(selection.from, selection.to).trim();
    if (!quote) return false;
    const surface = surfaceRef.current;
    if (!surface) return false;
    const rect = surface.getBoundingClientRect();
    const coords = view.coordsAtPos(selection.to);
    openComposer(
      {
        from: selection.from,
        to: selection.to,
        startLine: view.state.doc.lineAt(selection.from).number,
        endLine: view.state.doc.lineAt(selection.to).number,
        quote,
      },
      {
        anchorX: (coords?.right || rect.left + 60) - rect.left,
        anchorY: (coords?.bottom || rect.top + 90) - rect.top,
      },
    );
    return true;
  }

  function openViewer(commentId: string, clientX: number, clientY: number) {
    const comment = commentsRef.current.find((item) => item.id === commentId);
    const surface = surfaceRef.current;
    if (!comment || !surface) return;
    setPill(null);
    const rect = surface.getBoundingClientRect();
    const width = Math.min(292, Math.max(200, surface.clientWidth - 20));
    const left = clamp(clientX - rect.left - 16, 9, Math.max(9, surface.clientWidth - width - 9));
    const top = clamp(clientY - rect.top + 10, 44, Math.max(44, surface.clientHeight - 112));
    setViewer({ id: commentId, x: left, y: top });
  }

  function commitComposer(rawText: string) {
    if (!composer) return;
    const text = rawText.trim();
    if (!text) {
      closeComposer();
      return;
    }
    if (composer.editId) {
      commitComments(
        commentsRef.current.map((comment) =>
          comment.id === composer.editId ? { ...comment, text } : comment,
        ),
      );
    } else {
      commitComments([
        ...commentsRef.current,
        {
          id: `c_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
          from: composer.from,
          to: composer.to,
          startLine: composer.startLine,
          endLine: composer.endLine,
          quote: composer.quote,
          text,
          createdAt: Date.now(),
        },
      ]);
    }
    closeComposer();
  }

  function deleteComment(commentId: string) {
    commitComments(commentsRef.current.filter((comment) => comment.id !== commentId));
    setViewer(null);
  }

  function editCommentFromViewer() {
    if (!viewer) return;
    const comment = commentsRef.current.find((item) => item.id === viewer.id);
    if (!comment) return;
    openComposer(
      {
        from: comment.from,
        to: comment.to,
        startLine: comment.startLine,
        endLine: comment.endLine,
        quote: comment.quote,
      },
      {
        editId: comment.id,
        initialText: comment.text,
        anchorX: viewer.x + 18,
        anchorY: viewer.y - 6,
      },
    );
  }

  function sendCommentsToChat() {
    const target = pathRef.current;
    if (!target || commentsRef.current.length === 0) return;
    if (!inputActions) {
      showToast(tr("comment.inputUnavailable"));
      return;
    }
    const prompt = formatCommentsForComposer(target, commentsRef.current, tr);
    const separator = draft.length > 0 ? "\n\n" : "";
    let accepted = false;
    try {
      const span = inputActions.captureInsertion();
      accepted = inputActions.insertText(`${separator}${prompt}`, span);
    } catch {
      accepted = false;
    }
    if (!accepted) {
      showToast(tr("comment.inputUnavailable"));
      return;
    }
    // Keep the saved comments until the user explicitly clears them (or the
    // assistant runs open_markdown with clearComments). Inserting text into the
    // composer is only a handoff to a draft and must not destroy review notes.
    setHandedOff(true);
    setCommentsOpen(false);
    setViewer(null);
    setPill(null);
    showToast(tr("comment.inserted"));
  }

  function jumpToComment(comment: CommentDraft) {
    const view = viewRef.current;
    if (!view) return;
    const docLength = view.state.doc.length;
    const from = clamp(comment.from, 0, docLength);
    const to = clamp(Math.max(comment.to, from), from, docLength);
    view.dispatch({
      selection: { anchor: from, head: to },
      effects: EditorView.scrollIntoView(from, { y: "center" }),
    });
    view.focus();
    setCommentsOpen(false);
  }

  function editComment(comment: CommentDraft) {
    setCommentsOpen(false);
    openComposer(
      {
        from: comment.from,
        to: comment.to,
        startLine: comment.startLine,
        endLine: comment.endLine,
        quote: comment.quote,
      },
      {
        editId: comment.id,
        initialText: comment.text,
        anchorX: (surfaceRef.current?.clientWidth || 380) / 2,
        anchorY: Math.max(70, (surfaceRef.current?.clientHeight || 500) / 3),
      },
    );
  }

  function clearAllComments() {
    commitComments([], { decorate: true, persistDelay: 0 });
    setHandedOff(false);
    setConfirmClearComments(false);
  }

  function jumpToLine(line: number) {
    const view = viewRef.current;
    if (!view) return;
    const doc = view.state.doc;
    const targetLine = clamp(line, 1, doc.lines);
    const target = doc.line(targetLine);
    view.dispatch({
      selection: { anchor: target.from },
      effects: EditorView.scrollIntoView(target.from, { y: "center" }),
    });
    view.focus();
    setOutlineOpen(false);
  }

  function openMarkdownPath(targetPath: string) {
    if (!targetPath || targetPath === pathRef.current) return;
    try {
      const address = markdownFileAddress(sessionId, targetPath);
      const wasPage = !path;
      tab.actions.openResource(address);
      if (wasPage) tab.actions.close();
    } catch (reason) {
      showToast(errorMessage(reason));
    }
  }

  actionsRef.current = {
    applyLoadedDocument,
    requestReload,
    saveNow,
    handleDocChange,
    hidePill,
    checkSelection,
    openComposerForSelection,
    openViewer,
    restoreScroll,
    openLightbox,
    closeComposer,
    dismissComposerIfEmpty,
    flushScrollSave,
    persistCommentsNow,
  };
  activeRef.current = {
    composer,
    viewer,
    pill,
    pickerOpen,
    lightbox,
    comments,
    outlineOpen,
    commentsOpen,
  };

  // Read the active resource (or show the guide page's welcome surface).
  useEffect(() => {
    if (!path) {
      setLoading(false);
      setLoadError(null);
      setMeta(null);
      return;
    }
    const requestId = ++loadSeqRef.current;
    pathRef.current = path;
    if (remoteHost) {
      setLoading(false);
      setMeta(null);
      setLoadError(tr("remote.unsupported"));
      return () => {
        loadSeqRef.current += 1;
      };
    }
    setLoading(true);
    setLoadError(null);
    setMeta(null);
    setConflict(false);
    editorApi
      .read(path, cwd)
      .then((doc) => {
        if (requestId !== loadSeqRef.current) return;
        applyLoadedDocument(doc);
      })
      .catch((reason) => {
        if (requestId !== loadSeqRef.current) return;
        setLoading(false);
        setLoadError(errorMessage(reason));
      });
    return () => {
      loadSeqRef.current += 1;
    };
  }, [path, cwd, remoteHost]);

  // Build the CodeMirror live-preview surface for each loaded document generation.
  useEffect(() => {
    if (loading || loadError || !meta || docEpoch === 0) return;
    const host = cmHostRef.current;
    if (!host) return;
    viewRef.current?.destroy();
    viewRef.current = null;
    const imageCache = new Map<string, string>();
    const imageLoader = (src: string, fullRes?: boolean) =>
      Promise.resolve(
        editorApi.imageUrl(meta.path, src, fullRes === true),
      );
    const extensions = [
      history(),
      EditorView.lineWrapping,
      keymap.of([
        {
          key: "Mod-s",
          run: () => {
            void actionsRef.current.saveNow(false);
            return true;
          },
        },
        {
          key: "Mod-Shift-m",
          run: (view: EditorView) => actionsRef.current.openComposerForSelection(view),
        },
        indentWithTab,
        ...searchKeymap,
        ...defaultKeymap,
        ...historyKeymap,
      ]),
      ...createLivePreviewExtension(
        imageLoader,
        imageCache,
        (src, alt, currentUri) => {
          actionsRef.current.openLightbox(src, alt, currentUri);
        },
        {
          imageHint: tr("image.hint"),
          imagePlaceholder: tr("image.placeholder"),
          imageLoading: tr("image.loading"),
          imageNotFound: tr("image.notFound"),
          commentLabel: tr("prompt.comment"),
        },
      ),
      EditorView.updateListener.of((update: any) => {
        if (update.docChanged) actionsRef.current.handleDocChange(update);
        if (update.selectionSet && update.state.selection.main.empty) {
          actionsRef.current.hidePill();
        }
      }),
      EditorView.domEventHandlers({
        mouseup: (event: MouseEvent) => {
          window.setTimeout(() => {
            const view = viewRef.current;
            if (!view) return;
            const selection = view.state.selection.main;
            if (!selection.empty) {
              setViewer(null);
              actionsRef.current.checkSelection();
              return;
            }
            const target = event.target as HTMLElement | null;
            const highlight = target?.closest?.(".cm-comment-highlight") as HTMLElement | null;
            if (highlight?.dataset.commentId) {
              actionsRef.current.openViewer(
                highlight.dataset.commentId,
                event.clientX,
                event.clientY,
              );
            } else {
              actionsRef.current.checkSelection();
            }
          }, 15);
          return false;
        },
        keyup: (event: KeyboardEvent) => {
          void event;
          window.setTimeout(() => actionsRef.current.checkSelection(), 15);
          return false;
        },
        scroll: () => {
          actionsRef.current.hidePill();
          setViewer(null);
          if (!suppressScrollSaveRef.current) scheduleScrollSave();
          return false;
        },
        mousedown: () => {
          suppressScrollSaveRef.current = false;
          return false;
        },
        blur: () => {
          actionsRef.current.flushScrollSave();
          if (editRevRef.current !== savedRevRef.current) {
            void actionsRef.current.saveNow(false);
          }
          return false;
        },
      }),
    ];
    const view = new EditorView({
      parent: host,
      state: EditorState.create({
        doc: contentRef.current,
        extensions,
      }),
    });
    viewRef.current = view;
    view.dispatch({ effects: setCommentRanges.of(commentsRef.current) });
    actionsRef.current.restoreScroll(restoreScrollRef.current);
    return () => {
      view.destroy();
      if (viewRef.current === view) viewRef.current = null;
    };
  }, [docEpoch, meta?.path, loading, loadError]);

  // A page tab (opened from the guide) lists recent documents instead of a blank editor.
  useEffect(() => {
    if (path) return;
    let cancelled = false;
    setWelcomeLoading(true);
    editorApi
      .list(cwd)
      .then((result) => {
        if (cancelled) return;
        const seen = new Set<string>();
        const rows: ListedFile[] = [];
        for (const item of [...result.recentFiles, ...result.files]) {
          if (seen.has(item.path)) continue;
          seen.add(item.path);
          rows.push(item);
          if (rows.length >= 8) break;
        }
        setWelcomeRecent(rows);
      })
      .catch(() => {
        if (!cancelled) setWelcomeRecent([]);
      })
      .finally(() => {
        if (!cancelled) setWelcomeLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [path, cwd]);

  // Poll the open file only while its tab is actually visible.
  useEffect(() => {
    if (!path || !meta || !tab.visible || remoteHost) return;
    const timer = window.setInterval(() => {
      if (document.hidden || savingRef.current || !pathRef.current) return;
      void (async () => {
        const target = pathRef.current;
        if (!target) return;
        try {
          const stat = await editorApi.stat(target);
          if (!stat.exists) return;
          if (Math.abs(stat.mtimeMs - mtimeRef.current) <= 50) return;
          if (editRevRef.current !== savedRevRef.current) {
            setConflict(true);
            return;
          }
          await actionsRef.current.requestReload(
            commentsRef.current.length > 0,
            true,
          );
        } catch {
          // Transient errors leave the current editor in place.
        }
      })();
    }, 2500);
    return () => window.clearInterval(timer);
  }, [path, meta, tab.visible, remoteHost]);

  // Persist scroll and unsaved text on tab visibility changes.
  useEffect(() => {
    if (!tab.visible) {
      actionsRef.current.flushScrollSave();
      if (editRevRef.current !== savedRevRef.current) {
        void actionsRef.current.saveNow(false);
      }
    }
  }, [tab.visible]);

  // Window-level Escape and Mod-S behavior for the component-owned overlays.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        const active = activeRef.current;
        if (active.lightbox) return;
        if (active.composer) {
          event.preventDefault();
          actionsRef.current.dismissComposerIfEmpty();
          return;
        }
        if (active.pickerOpen) {
          event.preventDefault();
          setPickerOpen(false);
          return;
        }
        if (active.viewer) {
          event.preventDefault();
          setViewer(null);
          return;
        }
        if (active.pill) {
          event.preventDefault();
          setPill(null);
          return;
        }
        if (active.commentsOpen) {
          setCommentsOpen(false);
          return;
        }
        if (active.outlineOpen) setOutlineOpen(false);
      } else if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") {
        event.preventDefault();
        void actionsRef.current.saveNow(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  // Dismiss the floating comments when the user acts elsewhere in the application.
  useEffect(() => {
    const onMouseDown = (event: MouseEvent) => {
      const target = event.target as Element | null;
      if (!target?.closest) return;
      if (!target.closest(".mdle-selection-pill")) setPill(null);
      const active = activeRef.current;
      if (
        active.composer &&
        !target.closest(".mdle-composer") &&
        !target.closest(".mdle-selection-pill")
      ) {
        actionsRef.current.dismissComposerIfEmpty();
      }
      if (
        active.viewer &&
        !target.closest(".mdle-comment-viewer") &&
        !target.closest(".cm-comment-highlight")
      ) {
        setViewer(null);
      }
    };
    document.addEventListener("mousedown", onMouseDown, true);
    return () => document.removeEventListener("mousedown", onMouseDown, true);
  }, []);

  // Flush the last edit and draft comments when the DSH tab really closes.
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState !== "hidden") return;
      actionsRef.current.flushScrollSave();
      if (editRevRef.current !== savedRevRef.current) {
        void actionsRef.current.saveNow(false);
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      loadSeqRef.current += 1;
      if (autosaveTimerRef.current) window.clearTimeout(autosaveTimerRef.current);
      if (outlineTimerRef.current) window.clearTimeout(outlineTimerRef.current);
      if (commentsTimerRef.current) window.clearTimeout(commentsTimerRef.current);
      if (scrollTimerRef.current) window.clearTimeout(scrollTimerRef.current);
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
      if (pathRef.current && editRevRef.current !== savedRevRef.current) {
        void actionsRef.current.saveNow(false, true);
      }
      void actionsRef.current.persistCommentsNow(true);
      actionsRef.current.flushScrollSave();
    };
  }, []);

  const viewedComment = viewer
    ? comments.find((comment) => comment.id === viewer.id)
    : undefined;
  const displayName = meta?.fileName || (path ? fileNameOf(path) : tr("title"));

  return (
    <div className="mdle-root" ref={rootRef}>
      <div className="mdle-toolbar">
        <div className="mdle-toolbar-identity">
          <MarkdownMark />
          {meta ? (
            <span className="mdle-toolbar-path" title={meta.path}>
              {meta.dir}
            </span>
          ) : (
            <span className="mdle-toolbar-name" title={path || displayName}>
              {displayName}
            </span>
          )}
        </div>
        {meta ? (
          <span
            className="mdle-status"
            data-status={saveStatus}
            title={tr(`status.${saveStatus}`)}
            role="status"
            aria-live="polite"
          >
            <span className="mdle-status-dot" />
            <span className="mdle-status-text">{tr(`status.${saveStatus}`)}</span>
          </span>
        ) : null}
        {meta ? (
          <button
            type="button"
            className={`mdle-btn ghost ${outlineOpen ? "active" : ""}`}
            title={tr("toolbar.outlineTitle")}
            aria-label={tr("toolbar.outlineTitle")}
            aria-pressed={outlineOpen}
            onClick={() => {
              setOutlineOpen((open) => !open);
              setCommentsOpen(false);
            }}
          >
            <OutlineIcon />
            <span className="mdle-btn-label">{tr("toolbar.outline")}</span>
          </button>
        ) : null}
        {meta ? (
          <button
            type="button"
            className={`mdle-btn ${commentsOpen ? "active" : "comment-action"}`}
            title={`${tr("toolbar.commentsTitle")} · ${comments.length} ${tr("toolbar.commentsUnit")}`}
            aria-label={`${tr("toolbar.commentsTitle")} · ${comments.length} ${tr("toolbar.commentsUnit")}`}
            aria-expanded={commentsOpen}
            onClick={() => {
              setCommentsOpen((open) => !open);
              setOutlineOpen(false);
            }}
          >
            <CommentIcon />
            <span className="mdle-btn-label">{tr("toolbar.comments")}</span>
            {comments.length > 0 ? (
              <span className="mdle-comment-count">{comments.length}</span>
            ) : null}
          </button>
        ) : null}
        <button
          type="button"
          className="mdle-btn ghost"
          title={tr("toolbar.switchFile")}
          aria-label={tr("toolbar.switchFile")}
          onClick={() => setPickerOpen(true)}
        >
          <FolderIcon />
          <span className="mdle-btn-label">{tr("toolbar.switchFile")}</span>
        </button>
      </div>

      {conflict && meta ? (
        <div className="mdle-conflict" role="alert">
          <span>{tr("conflict.message")}</span>
          <div className="mdle-conflict-actions">
            <button
              type="button"
              className="mdle-btn"
              onClick={() => void requestReload(false, false)}
            >
              {tr("conflict.reload")}
            </button>
            <button
              type="button"
              className="mdle-btn primary"
              onClick={() => void saveNow(true)}
            >
              {tr("conflict.keep")}
            </button>
          </div>
        </div>
      ) : null}

      <div className="mdle-main" ref={surfaceRef}>
        {path ? (
          loading ? (
            <div className="mdle-loading">
              <div className="mdle-progress" />
              <span>{tr("empty.loading")}</span>
            </div>
          ) : loadError ? (
            <div className="mdle-error-state">
              <h3>{tr("error.title")}</h3>
              <p>{loadError}</p>
              {!remoteHost ? (
                <button
                  type="button"
                  className="mdle-btn primary"
                  onClick={() => void requestReload(false, false)}
                >
                  {tr("error.retry")}
                </button>
              ) : null}
            </div>
          ) : meta ? (
            <div className="mdle-cm-shell">
              <div className="mdle-cm-host" ref={cmHostRef} />
            </div>
          ) : null
        ) : (
          <div className="mdle-empty">
            <div className="mdle-empty-art">
              <FileTextIcon />
            </div>
            <h2>{tr("empty.title")}</h2>
            <p>{tr("empty.body")}</p>
            <p className="mdle-empty-hint">{tr("empty.commentHint")}</p>
            <button
              type="button"
              className="mdle-btn primary"
              onClick={() => setPickerOpen(true)}
            >
              {tr("empty.choose")}
            </button>
            {welcomeLoading ? (
              <div className="mdle-recent-title">{tr("empty.loading")}</div>
            ) : welcomeRecent.length > 0 ? (
              <div className="mdle-recent">
                <div className="mdle-recent-title">{tr("empty.recent")}</div>
                {welcomeRecent.map((item) => (
                  <button
                    type="button"
                    key={item.path}
                    className="mdle-recent-item"
                    onClick={() => openMarkdownPath(item.path)}
                  >
                    <span className="mdle-recent-name">{item.name}</span>
                    <span className="mdle-recent-path">
                      {item.dir || item.relPath || item.path}
                    </span>
                  </button>
                ))}
              </div>
            ) : null}
          </div>
        )}

        {outlineOpen && meta ? (
          <aside className="mdle-outline" aria-label={tr("outline.title")}>
            <div className="mdle-panel-header">
              <span>{tr("outline.title")}</span>
              <button
                type="button"
                className="mdle-mini"
                aria-label={tr("outline.close")}
                title={tr("outline.close")}
                onClick={() => setOutlineOpen(false)}
              >
                <CloseIcon />
              </button>
            </div>
            <div className="mdle-outline-list">
              {outline.length === 0 ? (
                <div className="mdle-file-empty">{tr("outline.empty")}</div>
              ) : (
                outline.map((heading, index) => (
                  <button
                    type="button"
                    key={`${heading.line}:${index}`}
                    className={`mdle-outline-item lvl-${heading.level}`}
                    title={heading.title}
                    onClick={() => jumpToLine(heading.line)}
                  >
                    {heading.title}
                  </button>
                ))
              )}
            </div>
          </aside>
        ) : null}

        {commentsOpen && meta ? (
          <aside
            className="mdle-outline mdle-comments-panel"
            aria-label={tr("comments.title")}
          >
            <div className="mdle-panel-header">
              <span>
                {tr("comments.title")} · {comments.length} {tr("toolbar.commentsUnit")}
              </span>
              <button
                type="button"
                className="mdle-mini"
                aria-label={tr("comments.close")}
                title={tr("comments.close")}
                onClick={() => setCommentsOpen(false)}
              >
                <CloseIcon />
              </button>
            </div>
            <div className="mdle-comments-list">
              {comments.length === 0 ? (
                <div className="mdle-file-empty">{tr("comments.empty")}</div>
              ) : (
                comments.map((comment) => (
                  <div className="mdle-comment-card" key={comment.id}>
                    <button
                      type="button"
                      className="mdle-comment-jump"
                      onClick={() => jumpToComment(comment)}
                    >
                      <span className="mdle-comment-line">
                        {comment.startLine === comment.endLine
                          ? `L${comment.startLine}`
                          : `L${comment.startLine}–L${comment.endLine}`}
                      </span>
                      <span className="mdle-comment-quote">
                        {comment.quote.replace(/\s+/g, " ").trim()}
                      </span>
                      <span className="mdle-comment-text">{comment.text}</span>
                    </button>
                    <div className="mdle-comment-card-actions">
                      <button
                        type="button"
                        className="mdle-mini"
                        onClick={() => editComment(comment)}
                      >
                        {tr("comment.edit")}
                      </button>
                      <button
                        type="button"
                        className="mdle-mini danger"
                        onClick={() => deleteComment(comment.id)}
                      >
                        {tr("comment.delete")}
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
            <div className="mdle-comments-footer">
              {commentsSaveFailed ? (
                <p className="mdle-comments-error" role="alert">
                  {tr("comments.saveFailed")}
                </p>
              ) : null}
              {handedOff ? (
                <p className="mdle-comments-hint">{tr("comments.insertedHint")}</p>
              ) : null}
              <div className="mdle-comments-footer-row">
                <button
                  type="button"
                  className="mdle-btn ghost"
                  disabled={comments.length === 0}
                  onClick={() => {
                    if (confirmClearComments) clearAllComments();
                    else setConfirmClearComments(true);
                  }}
                >
                  {confirmClearComments
                    ? tr("comments.confirmClear")
                    : tr("comments.clearAll")}
                </button>
                <button
                  type="button"
                  className="mdle-btn primary"
                  disabled={comments.length === 0 || !inputActions}
                  onClick={sendCommentsToChat}
                >
                  {handedOff ? tr("comments.resend") : tr("comments.send")}
                </button>
              </div>
            </div>
          </aside>
        ) : null}

        {pill ? (
          <div
            className="mdle-selection-pill"
            style={{ left: pill.x, top: pill.y }}
          >
            <button
              type="button"
              onMouseDown={(event) => {
                event.preventDefault();
                event.stopPropagation();
                openComposer(pill.target, {
                  anchorX: pill.anchorX,
                  anchorY: pill.anchorY,
                });
              }}
            >
              <CommentIcon />
              {tr("comment.add")}
            </button>
          </div>
        ) : null}

        {viewer && viewedComment ? (
          <div
            className="mdle-comment-viewer"
            style={{ left: viewer.x, top: viewer.y }}
          >
            <p>{viewedComment.text}</p>
            <div className="mdle-comment-viewer-actions">
              <button
                type="button"
                className="mdle-mini"
                onClick={editCommentFromViewer}
              >
                {tr("comment.edit")}
              </button>
              <button
                type="button"
                className="mdle-mini danger"
                onClick={() => deleteComment(viewedComment.id)}
              >
                {tr("comment.delete")}
              </button>
            </div>
          </div>
        ) : null}

        {composer ? (
          <div
            className="mdle-composer"
            style={{ left: composer.x, top: composer.y }}
          >
            <textarea
              ref={composerInputRef}
              defaultValue={composer.initialText}
              autoFocus
              placeholder={tr("comment.placeholder")}
              aria-label={tr("comment.placeholder")}
              onKeyDown={(event: ReactKeyboardEvent<HTMLTextAreaElement>) => {
                if (event.nativeEvent.isComposing) return;
                if (event.key === "Enter" && !event.shiftKey) {
                  event.preventDefault();
                  commitComposer(event.currentTarget.value);
                } else if (event.key === "Escape") {
                  event.preventDefault();
                  event.stopPropagation();
                  dismissComposerIfEmpty();
                }
              }}
            />
            <div className="mdle-composer-actions">
              <button
                type="button"
                className="mdle-btn ghost"
                onClick={closeComposer}
              >
                {tr("comment.cancel")}
              </button>
              <button
                type="button"
                className="mdle-btn primary"
                onClick={() =>
                  commitComposer(composerInputRef.current?.value || "")
                }
              >
                {tr("comment.save")}
              </button>
            </div>
          </div>
        ) : null}

        {toast ? (
          <div className="mdle-toast" role="status" aria-live="polite">
            {toast}
          </div>
        ) : null}

        {pickerOpen ? (
          <FilePicker
            currentPath={path || undefined}
            cwd={cwd}
            t={tr}
            onOpen={(target) => {
              openMarkdownPath(target);
              setPickerOpen(false);
            }}
            onClose={() => setPickerOpen(false)}
          />
        ) : null}
      </div>

      {lightbox ? (
        <ImageLightbox image={lightbox} t={tr} onClose={() => setLightbox(null)} />
      ) : null}
    </div>
  );
}
