import type {
  CommentDraft,
  ListResult,
  LoadedDocument,
  StatResult,
  WriteResult,
} from "./types";

const API_BASE = "/sideink/api";

export class ClientApiError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "ClientApiError";
    this.status = status;
    this.code = code;
  }
}

async function request<T>(
  route: string,
  payload: unknown,
  options: { keepalive?: boolean } = {},
): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${API_BASE}${route}`, {
      method: "POST",
      credentials: "same-origin",
      cache: "no-store",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
      keepalive: options.keepalive === true,
    });
  } catch (error) {
    throw new ClientApiError(
      0,
      "network",
      `无法连接 DSH Host：${error instanceof Error ? error.message : String(error)}`,
    );
  }
  let parsed: any = null;
  try {
    parsed = await response.json();
  } catch {
    // The structured error below still names the HTTP failure.
  }
  if (!response.ok || parsed?.ok === false) {
    throw new ClientApiError(
      response.status,
      String(parsed?.code || "request-failed"),
      String(parsed?.error || `请求失败（HTTP ${response.status}）`),
    );
  }
  return parsed as T;
}

export const editorApi = {
  read(path: string, workspace?: string) {
    return request<LoadedDocument>("/read", { path, workspace });
  },
  write(
    path: string,
    content: string,
    expectedMtimeMs: number,
    force: boolean,
    keepalive = false,
  ) {
    return request<WriteResult>(
      "/write",
      { path, content, expectedMtimeMs, force },
      { keepalive },
    );
  },
  stat(path: string) {
    return request<StatResult>("/stat", { path });
  },
  list(root: string | undefined, maxFiles = 150) {
    return request<ListResult>("/list", { root, maxFiles });
  },
  resolvePath(path: string, root: string | undefined) {
    return request<{ ok: true; path: string }>("/resolve", { path, root });
  },
  saveComments(path: string, comments: CommentDraft[], keepalive = false) {
    return request<{ ok: true; count: number }>(
      "/comments",
      { path, comments },
      { keepalive },
    );
  },
  saveScroll(path: string, topLine: number, scrollTop: number) {
    return request<{ ok: true }>("/scroll", { path, topLine, scrollTop });
  },
  imageUrl(mdPath: string, src: string, fullRes = false) {
    const params = new URLSearchParams({
      mdPath,
      src,
      fullRes: fullRes ? "1" : "0",
    });
    return `${API_BASE}/image?${params.toString()}`;
  },
};

export const EVENTS_URL = `${API_BASE}/events`;
