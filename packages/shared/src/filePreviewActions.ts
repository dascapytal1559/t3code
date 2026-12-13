/**
 * Fork: Cite and file links for an HTML file in the files panel. Only a script inside the page's
 * opaque-origin frame (or the phone's WebView) can read its selection and links as written. A
 * page's own script can send the same reports, so none may do more than the reader's own click.
 */

const READY_METHOD = "t3/notifications/file-preview-ready";
const ACTIONS_METHOD = "t3/file-preview/actions";
const CLEAR_SELECTION_METHOD = "t3/file-preview/clear-selection";
const SELECTION_METHOD = "t3/notifications/file-preview-selection";
const CONTEXT_MENU_METHOD = "t3/notifications/file-preview-context-menu";
const OPEN_FILE_METHOD = "t3/notifications/file-preview-open-file";

// Characters of text kept on each side of a selection, as the phone's Markdown view keeps them.
const CONTEXT_LENGTH = 400;

export interface FilePreviewRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** A selection in the page; its rects are in the page's viewport. */
export interface FilePreviewSelection {
  readonly text: string;
  readonly before: string;
  readonly after: string;
  readonly bounds: FilePreviewRect;
  /** The selection's last line box, where its actions sit. */
  readonly last: FilePreviewRect;
}

export interface FilePreviewActions {
  readonly cite: boolean;
  readonly contextMenu: boolean;
  readonly links: boolean;
}

function actionsScript(transport: "frame" | "native"): string {
  const method = JSON.stringify;
  const setup =
    transport === "frame"
      ? // The frame waits for the app to say what it offers; until then the page is untouched.
        `var P=window.parent,A=null;if(P===window)return;var post=function(m,p){P.postMessage({jsonrpc:"2.0",method:m,params:p},"*");};window.addEventListener("message",function(e){var d=e.data,q=d&&d.params;if(e.source!==P||!d||d.jsonrpc!=="2.0")return;if(d.method===${method(ACTIONS_METHOD)}&&q){A={cite:q.cite===true,contextMenu:q.contextMenu===true,links:q.links===true};queue();}else if(d.method===${method(CLEAR_SELECTION_METHOD)}){var s=getSelection();if(s)s.removeAllRanges();}});post(${method(READY_METHOD)},{});`
      : `var N=window.ReactNativeWebView,A={cite:true,contextMenu:false,links:true};if(!N||window.parent!==window)return;var post=function(m,p){N.postMessage(JSON.stringify({jsonrpc:"2.0",method:m,params:p}));};`;
  // Text the page does not show as its own: script and style bodies, inert copies.
  const shown = `var H=/^(?:SCRIPT|STYLE|NOSCRIPT|TEMPLATE)$/,F=0,S=false,D=false;function shown(t){for(var e=t.parentElement;e;e=e.parentElement)if(H.test(e.tagName))return false;return true;}`;
  // The text beside one end of the selection, walked node by node so a long page costs nothing.
  const side = `function side(c,o,f){var w=document.createTreeWalker(document.documentElement,4),s="",k,t;if(c.nodeType===3){s=f?c.data.slice(o):c.data.slice(0,o);w.currentNode=c;}else if(f){k=c.childNodes[o];if(k){w.currentNode=k;if(k.nodeType===3&&shown(k))s=k.data;}else{for(k=c;k.lastChild;)k=k.lastChild;w.currentNode=k;}}else{k=c.childNodes[o-1];if(k){for(;k.lastChild;)k=k.lastChild;w.currentNode=k;if(k.nodeType===3&&shown(k))s=k.data;}else w.currentNode=c;}while(s.length<${CONTEXT_LENGTH}&&(t=f?w.nextNode():w.previousNode()))if(shown(t))s=f?s+t.data:t.data+s;return f?s.slice(0,${CONTEXT_LENGTH}):s.slice(-${CONTEXT_LENGTH});}`;
  const report = `function box(r){return {x:r.left,y:r.top,width:r.width,height:r.height};}function report(){F=0;if(!A||!A.cite||D)return;var s=getSelection(),r,t,c;if(s&&!s.isCollapsed&&s.rangeCount===1){t=s.toString();if(t.trim()){r=s.getRangeAt(0);c=r.getClientRects();post(${method(SELECTION_METHOD)},{text:t,before:side(r.startContainer,r.startOffset,false),after:side(r.endContainer,r.endOffset,true),bounds:box(r.getBoundingClientRect()),last:box(c.length?c[c.length-1]:r.getBoundingClientRect())});S=true;return;}}if(S){S=false;post(${method(SELECTION_METHOD)},null);}}function queue(){if(!F)F=requestAnimationFrame(report);}document.addEventListener("selectionchange",queue);`;
  // Only the frame's app draws actions beside the selection, so only it needs them to follow it.
  const follow =
    transport === "frame"
      ? // A mouse drag shows its actions once it ends, as the thread's selections do.
        `window.addEventListener("pointerdown",function(e){if(e.isTrusted&&e.pointerType==="mouse"&&e.button===0){D=true;if(S){S=false;post(${method(SELECTION_METHOD)},null);}}},true);window.addEventListener("pointerup",function(e){if(e.pointerType==="mouse"&&D){D=false;queue();}},true);window.addEventListener("pointercancel",function(){if(D){D=false;queue();}},true);window.addEventListener("scroll",queue,{capture:true,passive:true});window.addEventListener("resize",queue);window.addEventListener("contextmenu",function(e){var s=getSelection(),c,i;if(!A||!A.contextMenu||!e.isTrusted||!s||s.isCollapsed||s.rangeCount!==1||!s.toString().trim())return;if(e.button!==-1){c=s.getRangeAt(0).getClientRects();for(i=0;i<c.length;i++)if(e.clientX>=c[i].left&&e.clientX<=c[i].right&&e.clientY>=c[i].top&&e.clientY<=c[i].bottom)break;if(i===c.length)return;}e.preventDefault();if(F)cancelAnimationFrame(F);report();post(${method(CONTEXT_MENU_METHOD)},{x:e.clientX,y:e.clientY,keyboard:e.button===-1});},true);`
      : "";
  // A link to a path (relative, absolute or file:) names a file beside the page; a web link,
  // a fragment, any other scheme and a link the page handled itself keep the page's own behaviour.
  const links = `window.addEventListener("click",function(e){var l,h;if(!A||!A.links||!e.isTrusted||e.button!==0||e.defaultPrevented)return;l=e.composedPath().find(function(t){return t&&t.matches&&t.matches("a[href]");});if(!l)return;h=(l.getAttribute("href")||"").trim();if(!h||h[0]==="#"||h[0]==="?"||h.slice(0,2)==="//"||/^[a-z][a-z\\d+.-]*:/i.test(h)&&!/^file:/i.test(h)&&!/^[a-z]:[\\\\/]/i.test(h))return;e.preventDefault();post(${method(OPEN_FILE_METHOD)},{href:h});});`;
  return `(function(){${setup}${shown}${side}${report}${follow}${links}})();`;
}

/** Appended after a served workspace page, beside upstream's scroll script. */
export const FILE_PREVIEW_ACTIONS_SCRIPT = `<script>${actionsScript("frame")}</script>`;

/** Injected into the phone's WebView, which loads the page as its top document. */
export const FILE_PREVIEW_NATIVE_ACTIONS_SCRIPT = `${actionsScript("native")}true;`;

export function filePreviewActionsMessage(actions: FilePreviewActions) {
  return { jsonrpc: "2.0", method: ACTIONS_METHOD, params: actions } as const;
}

export const FILE_PREVIEW_CLEAR_SELECTION_MESSAGE = {
  jsonrpc: "2.0",
  method: CLEAR_SELECTION_METHOD,
} as const;

function readMessage(data: unknown, method: string): { params: unknown } | undefined {
  if (typeof data !== "object" || data === null) return undefined;
  const message = data as Record<string, unknown>;
  return message.jsonrpc === "2.0" && message.method === method
    ? { params: message.params }
    : undefined;
}

const isNumber = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);

function readRect(value: unknown): FilePreviewRect | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const { x, y, width, height } = value as Record<string, unknown>;
  return isNumber(x) && isNumber(y) && isNumber(width) && isNumber(height)
    ? { x, y, width, height }
    : undefined;
}

export function isFilePreviewReady(data: unknown): boolean {
  return readMessage(data, READY_METHOD) !== undefined;
}

/** The page's selection, null once it has none, undefined for another message. */
export function readFilePreviewSelection(data: unknown): FilePreviewSelection | null | undefined {
  const message = readMessage(data, SELECTION_METHOD);
  if (message === undefined) return undefined;
  if (typeof message.params !== "object" || message.params === null) return null;
  const { text, before, after, bounds, last } = message.params as Record<string, unknown>;
  const boundsRect = readRect(bounds);
  const lastRect = readRect(last);
  return typeof text === "string" &&
    typeof before === "string" &&
    typeof after === "string" &&
    boundsRect !== undefined &&
    lastRect !== undefined
    ? {
        text,
        before: before.slice(-CONTEXT_LENGTH),
        after: after.slice(0, CONTEXT_LENGTH),
        bounds: boundsRect,
        last: lastRect,
      }
    : null;
}

export function readFilePreviewContextMenu(
  data: unknown,
): { readonly x: number; readonly y: number; readonly keyboard: boolean } | undefined {
  const message = readMessage(data, CONTEXT_MENU_METHOD);
  if (message === undefined || typeof message.params !== "object" || message.params === null) {
    return undefined;
  }
  const { x, y, keyboard } = message.params as Record<string, unknown>;
  return isNumber(x) && isNumber(y) ? { x, y, keyboard: keyboard === true } : undefined;
}

/** The link's address as the page wrote it. */
export function readFilePreviewOpenFile(data: unknown): string | undefined {
  const message = readMessage(data, OPEN_FILE_METHOD);
  if (message === undefined || typeof message.params !== "object" || message.params === null) {
    return undefined;
  }
  const { href } = message.params as Record<string, unknown>;
  return typeof href === "string" && href.trim().length > 0 ? href.trim() : undefined;
}
