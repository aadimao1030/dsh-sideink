import type { CommentDraft, OutlineHeading } from "./types";

export const MARKDOWN_PATTERN = "\\.(?:md|markdown)$";

export function fileNameOf(filePath: string): string {
  const normalized = filePath.replace(/\\/g, "/").replace(/\/+$/, "");
  return normalized.slice(normalized.lastIndexOf("/") + 1) || normalized;
}

/**
 * Decode the DSH file resource address into a native path. Resource tabs are
 * pinned to one address, so DSH deduplication and history restore this editor.
 */
export function parseMarkdownAddress(address: string): {
  path: string;
  sessionId: string;
  remoteHost: string;
} | null {
  if (typeof address !== "string" || !address.startsWith("dsh-resource://file/")) {
    return null;
  }
  try {
    const url = new URL(address);
    const parts = url.pathname.split("/").filter(Boolean);
    if (parts[0] !== "session" || parts.length < 3) return null;
    const sessionId = decodeURIComponent(parts[1]);
    let filePath = parts.slice(2).map((part) => decodeURIComponent(part)).join("/");
    if (!filePath.startsWith("/") && !/^[A-Za-z]:[\\/]/.test(filePath)) filePath = `/${filePath}`;
    return {
      path: filePath,
      sessionId,
      remoteHost: url.searchParams.get("host") || "",
    };
  } catch {
    return null;
  }
}

function encodeSegment(segment: string): string {
  return encodeURIComponent(segment).replace(/%3A/gi, ":");
}

/** Build the ordinary DSH file resource address; the rightbar owns opening it. */
export function markdownFileAddress(sessionId: string, filePath: string): string {
  const normalized = filePath.replace(/\\/g, "/");
  const encodedPath = normalized.split("/").map(encodeSegment).join("/");
  return `dsh-resource://file/session/${encodeURIComponent(sessionId)}/${encodedPath}`;
}

export function markdownNameOfAddress(address: string): string {
  const parsed = parseMarkdownAddress(address);
  return parsed ? fileNameOf(parsed.path) : "";
}

export function buildOutline(content: string): OutlineHeading[] {
  const headings: OutlineHeading[] = [];
  let inFence = false;
  const lines = content.split("\n");
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (/^\s*(```|~~~)/.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    const match = line.match(/^\s{0,3}(#{1,6})\s+(.*)$/);
    if (!match) continue;
    headings.push({
      level: Math.min(match[1].length, 4),
      title: match[2].replace(/[*_`~]|<\/?u>/g, "").trim(),
      line: index + 1,
    });
  }
  return headings;
}

export function hydrateCommentOffsets(
  rawComments: CommentDraft[],
  docText: string,
): CommentDraft[] {
  if (!Array.isArray(rawComments)) return [];
  const lines = docText.split("\n");
  const lineStarts: number[] = [];
  let offset = 0;
  for (const line of lines) {
    lineStarts.push(offset);
    offset += line.length + 1;
  }
  return rawComments
    .filter((comment) => comment && typeof comment.id === "string")
    .map((comment) => {
      if (typeof comment.from === "number" && typeof comment.to === "number") {
        return { ...comment };
      }
      const startLine = Math.max(1, Math.min(comment.startLine || 1, lines.length));
      const endLine = Math.max(
        startLine,
        Math.min(comment.endLine || startLine, lines.length),
      );
      const from = lineStarts[startLine - 1] || 0;
      const to =
        (lineStarts[endLine - 1] || 0) + (lines[endLine - 1]?.length || 0);
      return { ...comment, from, to };
    });
}

export function formatCommentsForComposer(
  filePath: string,
  comments: CommentDraft[],
  t?: (key: string) => string,
): string {
  const tr = t || ((key: string) => key);
  const lines = [
    tr("prompt.intro"),
    "",
    `${tr("prompt.file")}${filePath}`,
    tr("prompt.reread"),
    "",
  ];
  comments.forEach((comment, index) => {
    const location =
      comment.startLine === comment.endLine
        ? `L${comment.startLine}`
        : `L${comment.startLine}-L${comment.endLine}`;
    const quote = comment.quote.replace(/\s+/g, " ").trim();
    lines.push(
      `${index + 1}. [${location}] ${tr("prompt.quote")}${quote} | ${tr("prompt.comment")}${comment.text}`,
    );
  });
  return lines.join("\n");
}
