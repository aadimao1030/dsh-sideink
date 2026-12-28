import appCss from "./style.css";
import katexCss from "./katex.generated";
import { EVENTS_URL } from "./api";
import { EditorBody } from "./Editor";
import { MarkdownMark } from "./icons";
import { en, zh } from "./locales";
import {
  markdownFileAddress,
  markdownNameOfAddress,
  parseMarkdownAddress,
} from "./markdown";

const PLUGIN_ID = "dsh-sideink";
const NS = "mdLiveEditor";
const KIND = "md-live-editor";

export const inject = ["slots", "locale", "sidebarRightTabs", "sidebarRight"];

function installGlobalStylesheet(): () => void {
  const style = document.createElement("style");
  style.dataset.dshPluginStyle = PLUGIN_ID;
  style.textContent = `${katexCss}\n${appCss}`;
  document.head.appendChild(style);
  return () => style.remove();
}

export function apply(ctx: any): void {
  const t = ctx.locale.bind(NS);

  ctx.effect(
    () => ctx.locale.register(NS, { zh, en }),
    "md-live-editor: locale",
  );
  ctx.effect(
    installGlobalStylesheet,
    "md-live-editor: stylesheet",
  );
  ctx.effect(
    () =>
      ctx.sidebarRightTabs.register({
        id: PLUGIN_ID,
        kind: KIND,
        patterns: ["*.md", "*.markdown"],
        priority: "extension",
        keepMounted: true,
        canOpen: (address: string) => {
          const parsed = parseMarkdownAddress(address);
          return Boolean(parsed && !parsed.remoteHost);
        },
        title: (address: string) =>
          markdownNameOfAddress(address) || t("title"),
        guide: [
          {
            id: "markdown",
            order: 35,
            title: () => t("guide.title"),
            description: () => t("guide.description"),
            icon: MarkdownMark,
          },
        ],
      }),
    "md-live-editor: Markdown file handler and guide entry",
  );

  ctx.effect(
    () =>
      ctx.slots.inject("sidebar.right.pane.tab", () =>
        ctx.slots.register(
          {
            name: "sidebar.right.pane.tab",
            key: PLUGIN_ID,
            locale: NS,
          },
          EditorBody,
        ),
      ),
    "md-live-editor: right-sidebar editor tab",
  );

  // The Host tool wakes the already-loaded browser plugin through DSH's own
  // authenticated HTTP carrier. The matching resource tab is then opened by
  // the native rightbar controller, so deduplication and Session scoping stay native.
  if (typeof EventSource !== "undefined") {
    ctx.effect(() => {
      const source = new EventSource(EVENTS_URL);
      const onOpenRequest = (event: MessageEvent<string>) => {
        try {
          const request = JSON.parse(event.data) as {
            sessionId?: string;
            path?: string;
          };
          if (!request.sessionId || !request.path) return;
          const address = markdownFileAddress(request.sessionId, request.path);
          ctx.sidebarRight.openResourceIn(request.sessionId, address, {
            openMode: "foreground",
          });
        } catch (error) {
          console.error("SideInk could not open the requested document", error);
        }
      };
      source.addEventListener("open-request", onOpenRequest as EventListener);
      return () => {
        source.removeEventListener("open-request", onOpenRequest as EventListener);
        source.close();
      };
    }, "md-live-editor: Host open requests");
  }
}
