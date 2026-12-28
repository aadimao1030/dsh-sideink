import type { ReactNode } from "react";

function Svg({ children, className = "mdle-icon" }: { children: ReactNode; className?: string }) {
  return (
    <svg
      className={className}
      viewBox="0 0 18 18"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.35"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}

export function MarkdownMark({ className = "mdle-toolbar-mark" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M3 18.5V5.5h3l4.5 6 4.5-6h3v13h-2.8V9.7L12 15.6 8.8 9.7v8.8H3Z"
        fill="currentColor"
      />
      <circle cx="19.2" cy="18.2" r="3.2" fill="var(--dsw-alias-state-warn-primary)" />
    </svg>
  );
}

export function OutlineIcon() {
  return (
    <Svg>
      <path d="M3 4.5h12M5.5 9h9.5M8 13.5h7" />
      <circle cx="2" cy="4.5" r="0.6" fill="currentColor" stroke="none" />
      <circle cx="4" cy="9" r="0.6" fill="currentColor" stroke="none" />
      <circle cx="6" cy="13.5" r="0.6" fill="currentColor" stroke="none" />
    </Svg>
  );
}

export function FolderIcon() {
  return (
    <Svg>
      <path d="M2.3 5.2A1.2 1.2 0 0 1 3.5 4h3.2l1.5 1.8h6.3a1.2 1.2 0 0 1 1.2 1.2v6.8a1.2 1.2 0 0 1-1.2 1.2h-11a1.2 1.2 0 0 1-1.2-1.2V5.2Z" />
      <path d="M2.5 7.4h13" />
    </Svg>
  );
}

export function CommentIcon() {
  return (
    <Svg>
      <path d="M2.6 4.2A1.2 1.2 0 0 1 3.8 3h10.4a1.2 1.2 0 0 1 1.2 1.2v7.1a1.2 1.2 0 0 1-1.2 1.2H8.5l-3.1 2.7v-2.7H3.8a1.2 1.2 0 0 1-1.2-1.2V4.2Z" />
      <path d="M5.5 6.2h7M5.5 9h4.6" />
    </Svg>
  );
}

export function CloseIcon() {
  return (
    <Svg>
      <path d="m4.2 4.2 9.6 9.6M13.8 4.2l-9.6 9.6" />
    </Svg>
  );
}

export function FileTextIcon() {
  return (
    <Svg>
      <path d="M4.2 2.3h6.2l3.4 3.4v10H4.2z" />
      <path d="M10.3 2.5v3.4h3.4M6.5 8.5h5M6.5 11.3h5M6.5 14h3" />
    </Svg>
  );
}

export function ArrowRightIcon() {
  return (
    <Svg>
      <path d="M3 9h11.5M10.2 4.7 14.5 9l-4.3 4.3" />
    </Svg>
  );
}
