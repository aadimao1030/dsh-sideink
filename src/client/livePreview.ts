import {
  EditorView,
  Decoration,
  DecorationSet,
  WidgetType,
} from "@codemirror/view";
import {
  StateField,
  StateEffect,
  Range,
  EditorState,
} from "@codemirror/state";
import { marked } from "marked";
import katex from "katex";

export interface CommentRange {
  id: string;
  from: number;
  to: number;
  startLine: number;
  endLine: number;
  quote: string;
  text: string;
  createdAt: number;
}

export type ImageLoader = (src: string, fullRes?: boolean) => Promise<string | null>;
export type ImageZoomHandler = (src: string, alt: string, currentUri: string) => void;

export interface LivePreviewLabels {
  imageHint: string;
  imagePlaceholder: string;
  imageLoading: string;
  imageNotFound: string;
  commentLabel: string;
}

const DEFAULT_LABELS: LivePreviewLabels = {
  imageHint: "单击编辑链接 · 双击或按 Enter 放大查看",
  imagePlaceholder: "图片：",
  imageLoading: "加载图片中：",
  imageNotFound: "图片未找到：",
  commentLabel: "批注：",
};

export const setLivePreviewEnabled = StateEffect.define<boolean>();
export const setCommentRanges = StateEffect.define<CommentRange[]>();
export const setPendingSelection = StateEffect.define<{
  from: number;
  to: number;
} | null>();
export const triggerDecorationsRefresh = StateEffect.define<void>();

const tableHtmlCache = new Map<string, string>();
const katexHtmlCache = new Map<string, string>();

function renderCachedKatex(expr: string, displayMode: boolean): string {
  const key = `${displayMode ? "D" : "I"}:${expr}`;
  const hit = katexHtmlCache.get(key);
  if (hit !== undefined) return hit;
  let html: string;
  try {
    html = katex.renderToString(expr, { displayMode, throwOnError: false });
  } catch {
    html = displayMode
      ? `<pre>${escapeHtml(expr)}</pre>`
      : `<code>${escapeHtml(expr)}</code>`;
  }
  if (katexHtmlCache.size > 500) katexHtmlCache.clear();
  katexHtmlCache.set(key, html);
  return html;
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function renderMarkdownWithMath(mdText: string): string {
  const cached = tableHtmlCache.get(mdText);
  if (cached !== undefined) return cached;

  const mathTokens: string[] = [];
  const tokenKey = (idx: number) => `@@KATEX_TOKEN_${idx}@@`;

  const codeTokens: string[] = [];
  const codeKey = (idx: number) => `@@CODE_TOKEN_${idx}@@`;
  let working = mdText.replace(/(^|\n)(```[\s\S]*?```|~~~[\s\S]*?~~~)/g, (m) => {
    const idx = codeTokens.length;
    codeTokens.push(m);
    return codeKey(idx);
  });

  working = working.replace(/`[^`\n]+`/g, (m) => {
    const idx = codeTokens.length;
    codeTokens.push(m);
    return codeKey(idx);
  });

  working = working.replace(/\$\$([\s\S]+?)\$\$/g, (_m, expr) => {
    const idx = mathTokens.length;
    mathTokens.push(renderCachedKatex(expr.trim(), true));
    return tokenKey(idx);
  });

  working = working.replace(
    /(^|[^\\])\$(?!\s)([^$\n]+?)(?<!\s)\$/g,
    (full, prefix, expr) => {
      if (/^\d[\d,.\s]*$/.test(expr.trim())) return full;
      const idx = mathTokens.length;
      mathTokens.push(renderCachedKatex(expr.trim(), false));
      return `${prefix}${tokenKey(idx)}`;
    },
  );

  working = working.replace(
    /@@CODE_TOKEN_(\d+)@@/g,
    (_m, i) => codeTokens[Number(i)],
  );

  let html = marked.parse(working) as string;
  html = html.replace(
    /@@KATEX_TOKEN_(\d+)@@/g,
    (_m, i) => mathTokens[Number(i)],
  );
  if (tableHtmlCache.size > 200) tableHtmlCache.clear();
  tableHtmlCache.set(mdText, html);
  return html;
}

// Helper: click (not drag) enters raw source cleanly without blocking drag-selection
function bindClickToCursor(
  el: HTMLElement,
  view: EditorView,
  getPos: (ev: MouseEvent) => number,
) {
  let downX = 0;
  let downY = 0;
  el.addEventListener("mousedown", (ev) => {
    downX = ev.clientX;
    downY = ev.clientY;
  });
  el.addEventListener("mouseup", (ev) => {
    const dist = Math.hypot(ev.clientX - downX, ev.clientY - downY);
    const sel = window.getSelection();
    if (dist > 4 || (sel && sel.toString().trim().length > 0)) {
      return;
    }
    const target = Math.max(0, Math.min(getPos(ev), view.state.doc.length));
    view.dispatch({ selection: { anchor: target } });
    view.focus();
  });
}

class BulletWidget extends WidgetType {
  toDOM() {
    const span = document.createElement("span");
    span.className = "cm-md-bullet";
    span.textContent = "• ";
    return span;
  }
}

class EmspWidget extends WidgetType {
  toDOM() {
    const span = document.createElement("span");
    span.className = "cm-md-emsp";
    span.textContent = "\u3000";
    return span;
  }
}

// Inline horizontal rule widget inside normal .cm-line: full-height clickable hit area, ZERO margin!
class HrWidget extends WidgetType {
  constructor(readonly pos: number) {
    super();
  }
  eq(other: HrWidget) {
    return other.pos === this.pos;
  }
  toDOM(view: EditorView) {
    const wrap = document.createElement("span");
    wrap.className = "cm-md-hr-wrap";
    const line = document.createElement("span");
    line.className = "cm-md-hr-line";
    wrap.appendChild(line);
    bindClickToCursor(wrap, view, () => this.pos);
    return wrap;
  }
}

class MathWidget extends WidgetType {
  constructor(
    readonly expr: string,
    readonly displayMode: boolean,
    readonly pos: number,
  ) {
    super();
  }
  eq(other: MathWidget) {
    return (
      other.expr === this.expr &&
      other.displayMode === this.displayMode &&
      other.pos === this.pos
    );
  }
  toDOM(view: EditorView) {
    const el = document.createElement(this.displayMode ? "div" : "span");
    el.className = this.displayMode ? "cm-md-math-block" : "cm-md-math-inline";
    el.innerHTML = renderCachedKatex(this.expr, this.displayMode);
    bindClickToCursor(el, view, () => this.pos + 1);
    return el;
  }
}

class ImageWidget extends WidgetType {
  constructor(
    readonly alt: string,
    readonly src: string,
    readonly pos: number,
    readonly loader: ImageLoader,
    readonly cache: Map<string, string>,
    readonly onZoom?: ImageZoomHandler,
    readonly labels: LivePreviewLabels = DEFAULT_LABELS,
  ) {
    super();
  }
  eq(other: ImageWidget) {
    return other.src === this.src && other.alt === this.alt;
  }
  toDOM(view: EditorView) {
    // Outer padding wrapper (ZERO margin so CodeMirror HeightMap stays pixel-accurate!)
    const outer = document.createElement("div");
    outer.className = "cm-md-image-outer";
    outer.tabIndex = 0;
    outer.setAttribute("role", "button");
    outer.setAttribute(
      "aria-label",
      `${this.labels.imageHint}: ${this.alt || this.src}`,
    );

    const wrap = document.createElement("div");
    wrap.className = "cm-md-image-wrap";
    outer.appendChild(wrap);

    const img = document.createElement("img");
    img.className = "cm-md-image";
    img.alt = this.alt || this.src;
    img.loading = "lazy";
    img.decoding = "async";
    img.title = this.labels.imageHint;

    const cached = this.cache.get(this.src);
    if (cached) {
      img.src = cached;
      wrap.appendChild(img);
    } else if (/^https?:\/\/|^data:/i.test(this.src)) {
      img.src = this.src;
      wrap.appendChild(img);
    } else {
      const placeholder = document.createElement("div");
      placeholder.className = "cm-md-image-loading";
      placeholder.textContent = `${this.labels.imagePlaceholder}${this.alt || this.src}`;
      wrap.appendChild(placeholder);

      let started = false;
      const triggerLoad = () => {
        if (started) return;
        started = true;
        placeholder.textContent = `${this.labels.imageLoading}${this.alt || this.src}`;
        void this.loader(this.src).then((dataUri) => {
          if (dataUri) {
            img.src = dataUri;
            if (placeholder.parentNode === wrap) {
              wrap.replaceChild(img, placeholder);
              view.requestMeasure();
            }
          } else {
            placeholder.textContent = `${this.labels.imageNotFound}${this.src}`;
          }
        });
      };

      // Lazy load only when scrolled within 350px of viewport (prevents 12x simultaneous image RPC storms)
      if (typeof IntersectionObserver !== "undefined") {
        const observer = new IntersectionObserver(
          (entries) => {
            if (entries.some((e) => e.isIntersecting)) {
              observer.disconnect();
              triggerLoad();
            }
          },
          { rootMargin: "350px 0px" },
        );
        observer.observe(outer);
      } else {
        triggerLoad();
      }
    }

    img.addEventListener("load", () => view.requestMeasure());

    if (this.alt) {
      const cap = document.createElement("div");
      cap.className = "cm-md-image-caption";
      cap.textContent = this.alt;
      wrap.appendChild(cap);
    }

    // Separate single-click (edit Markdown link) from double-click (open centered lightbox)
    let downX = 0;
    let downY = 0;
    let clickTimer: number | null = null;
    outer.addEventListener("mousedown", (ev) => {
      downX = ev.clientX;
      downY = ev.clientY;
    });
    outer.addEventListener("mouseup", (ev) => {
      const dist = Math.hypot(ev.clientX - downX, ev.clientY - downY);
      const sel = window.getSelection();
      if (dist > 4 || (sel && sel.toString().trim().length > 0)) return;

      if (ev.detail >= 2) {
        if (clickTimer !== null) {
          window.clearTimeout(clickTimer);
          clickTimer = null;
        }
        const uri = img.getAttribute("src") || this.cache.get(this.src) || "";
        if (uri && this.onZoom) {
          ev.preventDefault();
          ev.stopPropagation();
          this.onZoom(this.src, this.alt, uri);
        }
        return;
      }

      if (clickTimer !== null) window.clearTimeout(clickTimer);
      clickTimer = window.setTimeout(() => {
        clickTimer = null;
        const target = Math.max(0, Math.min(this.pos, view.state.doc.length));
        view.dispatch({ selection: { anchor: target } });
        view.focus();
      }, 220);
    });

    outer.addEventListener("dblclick", (ev) => {
      if (clickTimer !== null) {
        window.clearTimeout(clickTimer);
        clickTimer = null;
      }
      const uri = img.getAttribute("src") || this.cache.get(this.src) || "";
      if (uri && this.onZoom) {
        ev.preventDefault();
        ev.stopPropagation();
        this.onZoom(this.src, this.alt, uri);
      }
    });

    outer.addEventListener("keydown", (ev) => {
      if (ev.key !== "Enter" && ev.key !== " ") return;
      ev.preventDefault();
      ev.stopPropagation();
      const uri = img.getAttribute("src") || this.cache.get(this.src) || this.src;
      if (uri && this.onZoom) this.onZoom(this.src, this.alt, uri);
    });

    return outer;
  }
  ignoreEvent(event: Event) {
    return (
      event.type === "mousedown" ||
      event.type === "mouseup" ||
      event.type === "dblclick"
    );
  }
}

class TableWidget extends WidgetType {
  constructor(
    readonly raw: string,
    readonly from: number,
    readonly to: number,
  ) {
    super();
  }
  eq(other: TableWidget) {
    return other.raw === this.raw;
  }
  toDOM(view: EditorView) {
    const wrap = document.createElement("div");
    wrap.className = "cm-md-table-wrap md-render";
    wrap.innerHTML = renderMarkdownWithMath(this.raw);

    bindClickToCursor(wrap, view, (ev) => {
      const tr = (ev.target as HTMLElement).closest("tr");
      if (tr) {
        const allRows = Array.from(wrap.querySelectorAll("tr"));
        const rowIdx = allRows.indexOf(tr);
        if (rowIdx >= 0) {
          const lineOffset = rowIdx === 0 ? 0 : rowIdx + 1;
          const startLineNum = view.state.doc.lineAt(this.from).number;
          const targetLineNum = Math.min(
            view.state.doc.lines,
            startLineNum + lineOffset,
          );
          return view.state.doc.line(targetLineNum).from;
        }
      }
      return this.from;
    });

    return wrap;
  }
  ignoreEvent(event: Event) {
    return (
      event.type === "mousedown" ||
      event.type === "mouseup" ||
      event.type === "mousemove"
    );
  }
}

function selectionTouches(
  state: EditorState,
  from: number,
  to: number,
): boolean {
  for (const r of state.selection.ranges) {
    if (r.from <= to && r.to >= from) return true;
  }
  return false;
}

// For inline formatting & heading hashes: only expand raw markers when cursor is collapsed
// (editing mode) OR when selection explicitly starts inside the marker itself, so drag-selecting
// rendered text NEVER causes sideways layout shift under the mouse!
function shouldRevealSpan(
  state: EditorState,
  spanFrom: number,
  spanTo: number,
  markers: Array<[number, number]>,
): boolean {
  const main = state.selection.main;
  if (main.empty) {
    return main.from >= spanFrom && main.from <= spanTo;
  }
  return markers.some(([mf, mt]) => main.from < mt && main.to > mf);
}

function buildLivePreviewDecorations(
  state: EditorState,
  enabled: boolean,
  imageLoader: ImageLoader,
  imageCache: Map<string, string>,
  onImageZoom?: ImageZoomHandler,
  labels: LivePreviewLabels = DEFAULT_LABELS,
): DecorationSet {
  if (!enabled) return Decoration.none;

  const doc = state.doc;
  const decos: Range<Decoration>[] = [];
  const replacedSpans: Array<[number, number]> = [];

  const isOccupied = (from: number, to: number) =>
    replacedSpans.some(([a, b]) => from < b && to > a);

  const addReplace = (from: number, to: number, deco: Decoration) => {
    if (from >= to || isOccupied(from, to)) return;
    replacedSpans.push([from, to]);
    decos.push(deco.range(from, to));
  };

  const isTableSep = (text: string) =>
    /^\s*\|?(\s*:?-{3,}:?\s*\|)+\s*:?-{3,}:?\s*\|?\s*$/.test(text);

  let inCodeFence = false;
  let fenceMarker = "";
  let lineNum = 1;
  const totalLines = doc.lines;

  while (lineNum <= totalLines) {
    const line = doc.line(lineNum);
    const text = line.text;

    // 1. YAML frontmatter
    if (lineNum === 1 && text.trim() === "---") {
      let endLine = 2;
      while (endLine <= totalLines && doc.line(endLine).text.trim() !== "---") {
        endLine++;
      }
      if (endLine <= totalLines) {
        for (let ln = 1; ln <= endLine; ln++) {
          decos.push(
            Decoration.line({ class: "cm-md-frontmatter-line" }).range(
              doc.line(ln).from,
            ),
          );
        }
        lineNum = endLine + 1;
        continue;
      }
    }

    // 2. Fenced code block
    const fenceMatch = text.match(/^\s*(```+|~~~+)/);
    if (fenceMatch) {
      decos.push(
        Decoration.line({ class: "cm-md-codeblock-line cm-md-fence-line" }).range(
          line.from,
        ),
      );
      if (!inCodeFence) {
        inCodeFence = true;
        fenceMarker = fenceMatch[1].slice(0, 3);
      } else if (text.trim().startsWith(fenceMarker)) {
        inCodeFence = false;
        fenceMarker = "";
      }
      lineNum++;
      continue;
    }
    if (inCodeFence) {
      decos.push(
        Decoration.line({ class: "cm-md-codeblock-line" }).range(line.from),
      );
      lineNum++;
      continue;
    }

    // 3. Multi-line Display Math $$ ... $$
    if (/^\s*\$\$\s*$/.test(text)) {
      let endLine = lineNum + 1;
      while (
        endLine <= totalLines &&
        !/^\s*\$\$\s*$/.test(doc.line(endLine).text)
      ) {
        endLine++;
      }
      if (endLine <= totalLines) {
        const blockFrom = line.from;
        const blockTo = doc.line(endLine).to;
        if (!selectionTouches(state, blockFrom, blockTo)) {
          const exprLines: string[] = [];
          for (let ln = lineNum + 1; ln < endLine; ln++) {
            exprLines.push(doc.line(ln).text);
          }
          addReplace(
            blockFrom,
            blockTo,
            Decoration.replace({
              widget: new MathWidget(exprLines.join("\n").trim(), true, blockFrom),
              block: true,
            }),
          );
        } else {
          for (let ln = lineNum; ln <= endLine; ln++) {
            decos.push(
              Decoration.line({ class: "cm-md-math-source-line" }).range(
                doc.line(ln).from,
              ),
            );
          }
        }
        lineNum = endLine + 1;
        continue;
      }
    }

    // 4. Single-line Display Math $$expr$$
    const singleMath = text.match(/^\s*\$\$(.+?)\$\$\s*$/);
    if (singleMath) {
      if (!selectionTouches(state, line.from, line.to)) {
        addReplace(
          line.from,
          line.to,
          Decoration.replace({
            widget: new MathWidget(singleMath[1].trim(), true, line.from),
            block: true,
          }),
        );
      }
      lineNum++;
      continue;
    }

    // 5. GFM Table block
    if (
      text.includes("|") &&
      lineNum + 1 <= totalLines &&
      isTableSep(doc.line(lineNum + 1).text)
    ) {
      let endLine = lineNum + 1;
      while (
        endLine + 1 <= totalLines &&
        doc.line(endLine + 1).text.trim() !== "" &&
        doc.line(endLine + 1).text.includes("|")
      ) {
        endLine++;
      }
      const blockFrom = line.from;
      const blockTo = doc.line(endLine).to;
      if (!selectionTouches(state, blockFrom, blockTo)) {
        const rawTable = doc.sliceString(blockFrom, blockTo);
        addReplace(
          blockFrom,
          blockTo,
          Decoration.replace({
            widget: new TableWidget(rawTable, blockFrom, blockTo),
            block: true,
          }),
        );
      } else {
        for (let ln = lineNum; ln <= endLine; ln++) {
          decos.push(
            Decoration.line({ class: "cm-md-table-source-line" }).range(
              doc.line(ln).from,
            ),
          );
        }
      }
      lineNum = endLine + 1;
      continue;
    }

    // 6. Standalone Image line ![alt](src)
    const imgMatch = text.match(
      /^\s*!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)\s*$/,
    );
    if (imgMatch) {
      const alt = imgMatch[1];
      const src = imgMatch[2];
      const active = selectionTouches(state, line.from, line.to);
      if (!active) {
        addReplace(
          line.from,
          line.to,
          Decoration.replace({
            widget: new ImageWidget(alt, src, line.from, imageLoader, imageCache, onImageZoom, labels),
            block: true,
          }),
        );
      } else {
        decos.push(
          Decoration.widget({
            widget: new ImageWidget(alt, src, line.from, imageLoader, imageCache, onImageZoom, labels),
            block: true,
            side: 1,
          }).range(line.to),
        );
      }
      lineNum++;
      continue;
    }

    // 7. Horizontal rule (inline widget inside normal .cm-line — clickable, selectable, deletable, zero margin!)
    if (/^\s{0,3}([-*_])(\s*\1){2,}\s*$/.test(text)) {
      if (!selectionTouches(state, line.from, line.to)) {
        addReplace(
          line.from,
          line.to,
          Decoration.replace({ widget: new HrWidget(line.from) }),
        );
      } else {
        decos.push(
          Decoration.mark({ class: "cm-md-syntax" }).range(line.from, line.to),
        );
      }
      lineNum++;
      continue;
    }

    // 8. Line-level styles (Heading, Blockquote, List)
    // Only reveal leading syntax markers (# / > / -) when cursor is at the marker itself,
    // so clicking or drag-selecting text inside a heading/quote/list NEVER shifts text sideways!
    const hMatch = text.match(/^(\s{0,3})(#{1,6})(\s+)/);
    if (hMatch) {
      const level = hMatch[2].length;
      decos.push(
        Decoration.line({ class: `cm-md-h cm-md-h${level}` }).range(line.from),
      );
      const markerFrom = line.from + hMatch[1].length;
      const markerTo = markerFrom + hMatch[2].length + hMatch[3].length;
      if (!shouldRevealSpan(state, markerFrom, markerTo, [[markerFrom, markerTo]])) {
        addReplace(markerFrom, markerTo, Decoration.replace({}));
      } else {
        decos.push(
          Decoration.mark({ class: "cm-md-syntax" }).range(markerFrom, markerTo),
        );
      }
    }

    const bqMatch = text.match(/^(\s{0,3}>\s?)/);
    if (bqMatch) {
      decos.push(
        Decoration.line({ class: "cm-md-blockquote" }).range(line.from),
      );
      const bqEnd = line.from + bqMatch[1].length;
      if (!shouldRevealSpan(state, line.from, line.to, [[line.from, bqEnd]])) {
        addReplace(line.from, bqEnd, Decoration.replace({}));
      } else {
        decos.push(
          Decoration.mark({ class: "cm-md-syntax" }).range(line.from, bqEnd),
        );
      }
    }

    const listMatch = text.match(/^(\s*)([-*+])(\s+)/);
    if (listMatch && !hMatch) {
      const markerFrom = line.from + listMatch[1].length;
      const markerTo = markerFrom + listMatch[2].length + listMatch[3].length;
      if (!shouldRevealSpan(state, markerFrom, markerTo, [[markerFrom, markerTo]])) {
        addReplace(
          markerFrom,
          markerTo,
          Decoration.replace({ widget: new BulletWidget() }),
        );
      } else {
        decos.push(
          Decoration.mark({ class: "cm-md-syntax" }).range(markerFrom, markerTo),
        );
      }
    }

    // 9. Inline decorations on this line
    // 9a. &emsp; visual Chinese paragraph indent
    const emspRe = /&emsp;/g;
    let m: RegExpExecArray | null;
    while ((m = emspRe.exec(text)) !== null) {
      const f = line.from + m.index;
      const t = f + m[0].length;
      if (!shouldRevealSpan(state, f, t, [[f, t]])) {
        addReplace(f, t, Decoration.replace({ widget: new EmspWidget() }));
      } else {
        decos.push(Decoration.mark({ class: "cm-md-syntax" }).range(f, t));
      }
    }

    // 9b. Inline code `...`
    const codeSpans: Array<[number, number]> = [];
    const codeRe = /(`+)([^`]+?)\1/g;
    while ((m = codeRe.exec(text)) !== null) {
      const f = line.from + m.index;
      const t = f + m[0].length;
      const tickLen = m[1].length;
      codeSpans.push([f, t]);
      decos.push(
        Decoration.mark({ class: "cm-md-code" }).range(f + tickLen, t - tickLen),
      );
      if (
        !shouldRevealSpan(state, f, t, [
          [f, f + tickLen],
          [t - tickLen, t],
        ])
      ) {
        addReplace(f, f + tickLen, Decoration.replace({}));
        addReplace(t - tickLen, t, Decoration.replace({}));
      } else {
        decos.push(
          Decoration.mark({ class: "cm-md-syntax" }).range(f, f + tickLen),
        );
        decos.push(
          Decoration.mark({ class: "cm-md-syntax" }).range(t - tickLen, t),
        );
      }
    }

    const inCodeSpan = (f: number, t: number) =>
      codeSpans.some(([a, b]) => f < b && t > a);

    // 9c. Inline math $...$
    const mathRe = /(^|[^\\])\$(?!\s)([^$\n]+?)(?<!\s)\$/g;
    while ((m = mathRe.exec(text)) !== null) {
      const prefixLen = m[1].length;
      const expr = m[2];
      if (/^\d[\d,.\s]*$/.test(expr.trim())) continue;
      const f = line.from + m.index + prefixLen;
      const t = line.from + m.index + m[0].length;
      if (inCodeSpan(f, t)) continue;
      if (!shouldRevealSpan(state, f, t, [[f, t]])) {
        addReplace(
          f,
          t,
          Decoration.replace({
            widget: new MathWidget(expr.trim(), false, f),
          }),
        );
      } else {
        decos.push(Decoration.mark({ class: "cm-md-math-source" }).range(f, t));
      }
    }

    // 9d. Markdown links [text](url)
    const linkRe = /(?<!!)\[([^\]]+)\]\(([^)]+)\)/g;
    while ((m = linkRe.exec(text)) !== null) {
      const f = line.from + m.index;
      const t = f + m[0].length;
      if (inCodeSpan(f, t)) continue;
      const labelStart = f + 1;
      const labelEnd = labelStart + m[1].length;
      decos.push(
        Decoration.mark({ class: "cm-md-link" }).range(labelStart, labelEnd),
      );
      if (
        !shouldRevealSpan(state, f, t, [
          [f, labelStart],
          [labelEnd, t],
        ])
      ) {
        addReplace(f, labelStart, Decoration.replace({}));
        addReplace(labelEnd, t, Decoration.replace({}));
      } else {
        decos.push(
          Decoration.mark({ class: "cm-md-syntax" }).range(f, labelStart),
        );
        decos.push(Decoration.mark({ class: "cm-md-syntax" }).range(labelEnd, t));
      }
    }

    // 9e. Bold **...**
    const boldRe = /\*\*([^\n*]+?)\*\*/g;
    while ((m = boldRe.exec(text)) !== null) {
      const f = line.from + m.index;
      const t = f + m[0].length;
      if (inCodeSpan(f, t)) continue;
      decos.push(Decoration.mark({ class: "cm-md-bold" }).range(f + 2, t - 2));
      if (
        !shouldRevealSpan(state, f, t, [
          [f, f + 2],
          [t - 2, t],
        ])
      ) {
        addReplace(f, f + 2, Decoration.replace({}));
        addReplace(t - 2, t, Decoration.replace({}));
      } else {
        decos.push(Decoration.mark({ class: "cm-md-syntax" }).range(f, f + 2));
        decos.push(Decoration.mark({ class: "cm-md-syntax" }).range(t - 2, t));
      }
    }

    // 9f. Italic *...*
    const italicRe = /(?<!\*)\*(?!\*)([^\n*]+?)(?<!\*)\*(?!\*)/g;
    while ((m = italicRe.exec(text)) !== null) {
      const f = line.from + m.index;
      const t = f + m[0].length;
      if (inCodeSpan(f, t)) continue;
      decos.push(Decoration.mark({ class: "cm-md-italic" }).range(f + 1, t - 1));
      if (
        !shouldRevealSpan(state, f, t, [
          [f, f + 1],
          [t - 1, t],
        ])
      ) {
        addReplace(f, f + 1, Decoration.replace({}));
        addReplace(t - 1, t, Decoration.replace({}));
      } else {
        decos.push(Decoration.mark({ class: "cm-md-syntax" }).range(f, f + 1));
        decos.push(Decoration.mark({ class: "cm-md-syntax" }).range(t - 1, t));
      }
    }

    // 9g. Strikethrough ~~...~~
    const strikeRe = /~~([^\n~]+?)~~/g;
    while ((m = strikeRe.exec(text)) !== null) {
      const f = line.from + m.index;
      const t = f + m[0].length;
      if (inCodeSpan(f, t)) continue;
      decos.push(Decoration.mark({ class: "cm-md-strike" }).range(f + 2, t - 2));
      if (
        !shouldRevealSpan(state, f, t, [
          [f, f + 2],
          [t - 2, t],
        ])
      ) {
        addReplace(f, f + 2, Decoration.replace({}));
        addReplace(t - 2, t, Decoration.replace({}));
      }
    }

    // 9h. HTML Underline <u>...</u>
    const uRe = /<u>([\s\S]*?)<\/u>/gi;
    while ((m = uRe.exec(text)) !== null) {
      const f = line.from + m.index;
      const t = f + m[0].length;
      if (inCodeSpan(f, t)) continue;
      decos.push(
        Decoration.mark({ class: "cm-md-underline" }).range(f + 3, t - 4),
      );
      if (
        !shouldRevealSpan(state, f, t, [
          [f, f + 3],
          [t - 4, t],
        ])
      ) {
        addReplace(f, f + 3, Decoration.replace({}));
        addReplace(t - 4, t, Decoration.replace({}));
      } else {
        decos.push(Decoration.mark({ class: "cm-md-syntax" }).range(f, f + 3));
        decos.push(Decoration.mark({ class: "cm-md-syntax" }).range(t - 4, t));
      }
    }

    lineNum++;
  }

  return Decoration.set(decos, true);
}

export function createLivePreviewExtension(
  imageLoader: ImageLoader,
  imageCache: Map<string, string>,
  onImageZoom?: ImageZoomHandler,
  labels: LivePreviewLabels = DEFAULT_LABELS,
) {
  const enabledField = StateField.define<boolean>({
    create: () => true,
    update(val, tr) {
      for (const e of tr.effects) {
        if (e.is(setLivePreviewEnabled)) return e.value;
      }
      return val;
    },
  });

  const liveDecoField = StateField.define<DecorationSet>({
    create(state) {
      return buildLivePreviewDecorations(state, true, imageLoader, imageCache, onImageZoom, labels);
    },
    update(deco, tr) {
      const enabled = tr.state.field(enabledField);
      let toggled = false;
      let forced = false;
      for (const e of tr.effects) {
        if (e.is(setLivePreviewEnabled)) toggled = true;
        if (e.is(triggerDecorationsRefresh)) forced = true;
      }
      if (tr.docChanged || tr.selection || toggled || forced) {
        return buildLivePreviewDecorations(
          tr.state,
          enabled,
          imageLoader,
          imageCache,
          onImageZoom,
          labels,
        );
      }
      return deco;
    },
    provide: (f) => EditorView.decorations.from(f),
  });

  const commentDecoField = StateField.define<DecorationSet>({
    create: () => Decoration.none,
    update(deco, tr) {
      for (const e of tr.effects) {
        if (e.is(setCommentRanges)) {
          const docLen = tr.state.doc.length;
          const ranges: Range<Decoration>[] = [];
          for (const c of e.value) {
            const f = Math.max(0, Math.min(c.from, docLen));
            const t = Math.max(f, Math.min(c.to, docLen));
            if (t > f) {
              ranges.push(
                Decoration.mark({
                  class: "cm-comment-highlight",
                  attributes: {
                    "data-comment-id": c.id,
                    title: `${labels.commentLabel}${c.text}`.slice(0, 300),
                    "aria-label": `${labels.commentLabel}${c.text}`.slice(0, 300),
                  },
                }).range(f, t),
              );
            }
          }
          return Decoration.set(ranges, true);
        }
      }
      if (tr.docChanged) {
        return deco.map(tr.changes);
      }
      return deco;
    },
    provide: (f) => EditorView.decorations.from(f),
  });

  const pendingSelField = StateField.define<DecorationSet>({
    create: () => Decoration.none,
    update(deco, tr) {
      for (const e of tr.effects) {
        if (e.is(setPendingSelection)) {
          if (!e.value) return Decoration.none;
          const docLen = tr.state.doc.length;
          const f = Math.max(0, Math.min(e.value.from, docLen));
          const t = Math.max(f, Math.min(e.value.to, docLen));
          if (t > f) {
            return Decoration.set([
              Decoration.mark({ class: "cm-pending-selection" }).range(f, t),
            ]);
          }
          return Decoration.none;
        }
      }
      if (tr.docChanged) return deco.map(tr.changes);
      return deco;
    },
    provide: (f) => EditorView.decorations.from(f),
  });

  return [enabledField, liveDecoField, commentDecoField, pendingSelField];
}
