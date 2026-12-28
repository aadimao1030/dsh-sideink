export interface CommentDraft {
  id: string;
  from: number;
  to: number;
  startLine: number;
  endLine: number;
  quote: string;
  text: string;
  createdAt: number;
}

export interface ScrollRecord {
  topLine?: number;
  scrollTop?: number;
  updatedAt?: number;
}

export interface ListedFile {
  path: string;
  name: string;
  relPath?: string;
  dir?: string;
  mtimeMs?: number;
  size?: number;
}

export interface LoadedDocument {
  ok: true;
  path: string;
  fileName: string;
  dir: string;
  content: string;
  mtimeMs: number;
  size: number;
  lineCount: number;
  comments: CommentDraft[];
  scroll: ScrollRecord | null;
  recentFiles: string[];
  workspaceRoot: string;
}

export interface WriteResult {
  ok: boolean;
  conflict?: boolean;
  path?: string;
  mtimeMs?: number;
  size?: number;
  lineCount?: number;
  diskMtimeMs?: number;
  diskContent?: string;
}

export interface ListResult {
  ok: true;
  rootDir: string;
  files: ListedFile[];
  recentFiles: ListedFile[];
}

export interface StatResult {
  exists: boolean;
  mtimeMs: number;
  size: number;
}

export interface OutlineHeading {
  level: number;
  title: string;
  line: number;
}
