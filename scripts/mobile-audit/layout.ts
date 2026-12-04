/**
 * Layout checks over one agent-device raw snapshot, each a mistake a still picture shows:
 * tappable areas that overlap, an element cut off by its sheet, scroll area or the screen edge,
 * and a raw `{placeholder}` left in text on screen. Findings use the audit's finding shape, so
 * `mobile:audit compare` reports a new one as a regression.
 */
import type { AuditFinding, AuditRect, RawSnapshotData, RawSnapshotNode } from "./diff.ts";

export const LAYOUT_FINDING_KINDS = ["overlap", "cut-off", "placeholder"] as const;
export type LayoutFindingKind = (typeof LAYOUT_FINDING_KINDS)[number];

const TAPPABLE_KINDS = new Set([
  "button",
  "link",
  "switch",
  "slider",
  "text-field",
  "text-view",
  "search-field",
  "cell",
  "menu-item",
  "tab",
]);
const SCROLL_KINDS = new Set(["scroll-area", "table", "collection"]);
const SCROLL_TYPES = new Set(["ScrollView", "Table", "CollectionView", "ScrollArea"]);
// A sheet or popover is drawn on a view the system adds around presented content.
const SHEET_ROLES = /^(UIDropShadowView|_UISheetPresentationControllerDimmingView|_UIPopoverView)$/;
// `{name}` or the start of an ICU `{count, plural, ...}` left unfilled; JSON keys are quoted.
const PLACEHOLDER = /\{\s*([A-Za-z_][\w.]*)\s*[,}]/;
// Rounding in UIKit frames: edges this close count as touching, not overlapping or cut.
const TOLERANCE = 1.5;
const MIN_OVERLAP = 4;
// A tappable this big is a modal's backdrop, which closes it, not a control.
const BACKDROP_SHARE = 0.9;
const DIMMING_ROLES = /DimmingView$/;
// UIKit's private views (a sheet's grabber, an edit menu's page buttons) lay themselves out.
const SYSTEM_ROLES = /^_UI/;

const area = (rect: AuditRect) => Math.max(0, rect.width) * Math.max(0, rect.height);

export function intersect(a: AuditRect, b: AuditRect): AuditRect | undefined {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const width = Math.min(a.x + a.width, b.x + b.width) - x;
  const height = Math.min(a.y + a.height, b.y + b.height) - y;
  return width > TOLERANCE && height > TOLERANCE ? { x, y, width, height } : undefined;
}

const roundRect = (rect: AuditRect): AuditRect => ({
  x: Math.round(rect.x),
  y: Math.round(rect.y),
  width: Math.round(rect.width),
  height: Math.round(rect.height),
});

const nameOf = (node: RawSnapshotNode) =>
  (node.label || node.text || node.value || node.identifier || node.type || "unnamed").trim();

const textOf = (node: RawSnapshotNode) =>
  [node.label, node.text, node.value, node.contentDescription].filter(Boolean).join("\n");

const isScrollArea = (node: RawSnapshotNode) =>
  SCROLL_KINDS.has(node.kind ?? "") || SCROLL_TYPES.has(node.type ?? "");

/**
 * A control on screen, or possibly so: a disabled one is not hittable, and may be drawn (Send in
 * an empty box) or hidden. One under another screen is neither hittable nor disabled.
 */
function isTappable(node: RawSnapshotNode) {
  if (node.hittable !== true && node.enabled !== false) return false;
  if (!node.rect || area(node.rect) === 0) return false;
  if (node.systemBar || node.keyboardOwned) return false;
  if (TAPPABLE_KINDS.has(node.kind ?? "")) return true;
  // React Native's native menus are plain views that open a menu when pressed.
  return node.role === "MenuView" && Boolean(node.label);
}

interface Tree {
  /** Nodes on top: those under a modal's backdrop are left out. */
  readonly nodes: ReadonlyArray<RawSnapshotNode>;
  /** Every node, for text still visible under a backdrop. */
  readonly all: ReadonlyArray<RawSnapshotNode>;
  readonly viewport: AuditRect;
  readonly ancestors: (node: RawSnapshotNode) => ReadonlyArray<RawSnapshotNode>;
  /** The presentation the node is drawn in: its window's child, later ones on top. */
  readonly layerOf: (node: RawSnapshotNode) => number;
}

const contains = (outer: AuditRect, inner: AuditRect) =>
  inner.x >= outer.x - TOLERANCE &&
  inner.y >= outer.y - TOLERANCE &&
  inner.x + inner.width <= outer.x + outer.width + TOLERANCE &&
  inner.y + inner.height <= outer.y + outer.height + TOLERANCE;

/**
 * A disabled control is drawn but not hittable, as is one hidden behind another, which the
 * tree cannot tell apart; it counts only where it shows past a hittable one.
 */
const hiddenPair = (a: RawSnapshotNode, b: RawSnapshotNode) =>
  a.hittable !== true
    ? b.hittable !== true || contains(b.rect!, a.rect!)
    : b.hittable !== true && contains(a.rect!, b.rect!);

const sameRect = (a: AuditRect, b: AuditRect) =>
  Math.abs(a.x - b.x) <= TOLERANCE &&
  Math.abs(a.y - b.y) <= TOLERANCE &&
  Math.abs(a.width - b.width) <= TOLERANCE &&
  Math.abs(a.height - b.height) <= TOLERANCE;

/**
 * Whether `a` and `b` sit in two same-frame layers of one stack, such as a list row drawn over
 * its swipe actions: the later layer hides the earlier one on purpose.
 */
function stacked(tree: Tree, a: RawSnapshotNode, b: RawSnapshotNode) {
  const aChain = [a, ...tree.ancestors(a)];
  const bChain = [b, ...tree.ancestors(b)];
  const shared = aChain.findIndex((node) => bChain.includes(node));
  if (shared < 1) return false;
  const aLayer = aChain[shared - 1]!;
  const bLayer = bChain[bChain.indexOf(aChain[shared]!) - 1];
  if (!bLayer || aLayer === a || bLayer === b) return false;
  return sameRect(aLayer.rect!, bLayer.rect!);
}

const isBackdrop = (node: RawSnapshotNode, viewport: AuditRect) =>
  DIMMING_ROLES.test(node.role ?? "") ||
  (isTappable(node) && area(node.rect!) >= area(viewport) * BACKDROP_SHARE);

function treeOf(raw: RawSnapshotData): Tree {
  const byIndex = new Map(raw.nodes.map((node) => [node.index, node]));
  const cache = new Map<number, ReadonlyArray<RawSnapshotNode>>();
  const ancestors = (node: RawSnapshotNode): ReadonlyArray<RawSnapshotNode> => {
    const cached = cache.get(node.index);
    if (cached) return cached;
    const chain: RawSnapshotNode[] = [];
    const seen = new Set([node.index]);
    for (let parent = node.parentIndex; parent !== undefined;) {
      const next = byIndex.get(parent);
      if (!next || seen.has(next.index)) break;
      seen.add(next.index);
      chain.push(next);
      parent = next.parentIndex;
    }
    cache.set(node.index, chain);
    return chain;
  };
  const root = raw.nodes[0]?.rect;
  const viewport = raw.viewport
    ? { x: 0, y: 0, ...raw.viewport }
    : (root ?? { x: 0, y: 0, width: 0, height: 0 });
  // iOS lists one element twice (a view and its accessibility element) at the same frame.
  const seen = new Set<string>();
  const all = raw.nodes.filter((node) => {
    if (!node.rect) return false;
    const key = `${nameOf(node)}|${Object.values(roundRect(node.rect)).join(",")}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  // Each presentation (the app, a modal, a menu) is its own child of the window, in the order
  // drawn. React Native's modals are plain views, so a backdrop marks one as covering the rest.
  const layerOf = (node: RawSnapshotNode) => {
    const chain = [node, ...ancestors(node)];
    const window = chain.findIndex((candidate) => candidate.type === "Window");
    return (window > 0 ? chain[window - 1]! : chain.at(-1)!).index;
  };
  const covering = all.reduce(
    (top, node) => (isBackdrop(node, viewport) ? Math.max(top, layerOf(node)) : top),
    -1,
  );
  const nodes = all.filter((node) => layerOf(node) >= covering);
  return { nodes, all, viewport, ancestors, layerOf };
}

const finding = (
  kind: LayoutFindingKind,
  node: RawSnapshotNode,
  rect: AuditRect,
  detail: string,
  label = nameOf(node),
): AuditFinding => ({
  ref: node.ref ?? `@${node.index}`,
  kind,
  severity: "error",
  role: node.kind ?? node.type ?? "element",
  label,
  ...(node.identifier ? { identifier: node.identifier } : {}),
  rect: roundRect(rect),
  detail,
});

/**
 * Two tappable areas that overlap by more than 4pt each way, so a tap may land on the wrong one.
 * Both must sit in the same presentation and the same scroll area, or both outside one: content
 * scrolled under a fixed header or bar is meant to pass beneath it, and a menu over its button.
 */
function overlaps(tree: Tree): AuditFinding[] {
  const tappable = tree.nodes.filter(
    (node) =>
      isTappable(node) &&
      !isBackdrop(node, tree.viewport) &&
      intersect(node.rect!, tree.viewport) !== undefined &&
      !tree.ancestors(node).some((parent) => parent.kind === "tab-bar"),
  );
  const found: AuditFinding[] = [];
  for (const [index, a] of tappable.entries()) {
    for (const b of tappable.slice(index + 1)) {
      if (tree.ancestors(a).includes(b) || tree.ancestors(b).includes(a)) continue;
      if (tree.layerOf(a) !== tree.layerOf(b) || stacked(tree, a, b) || hiddenPair(a, b)) continue;
      if (tree.ancestors(a).find(isScrollArea) !== tree.ancestors(b).find(isScrollArea)) continue;
      const shared = intersect(a.rect!, b.rect!);
      if (!shared || shared.width <= MIN_OVERLAP || shared.height <= MIN_OVERLAP) continue;
      const [first, second] = a.rect!.x <= b.rect!.x ? [a, b] : [b, a];
      found.push(
        finding(
          "overlap",
          first,
          shared,
          `"${nameOf(first)}" overlaps "${nameOf(second)}" by ${Math.round(shared.width)}×${Math.round(shared.height)}pt`,
          `${nameOf(first)} × ${nameOf(second)}`,
        ),
      );
    }
  }
  return found;
}

/** How much of `rect` is inside `bounds`, from 0 to 1. */
const visibleShare = (rect: AuditRect, bounds: AuditRect) =>
  area(rect) === 0
    ? 1
    : area(intersect(rect, bounds) ?? { x: 0, y: 0, width: 0, height: 0 }) / area(rect);

const singlePage = (scroll: RawSnapshotNode, tree: Tree) =>
  tree.nodes.some(
    (node) =>
      node.parentIndex === scroll.index && /^Vertical scroll bar, 1 page$/.test(node.label ?? ""),
  );

/**
 * An element its sheet, scroll area or the screen edge cuts off. A sheet must show all it holds
 * when it opens, so its content past the sheet's edge counts even when it scrolls; content a
 * full-screen list scrolls past its edge does not.
 */
function cutOffs(tree: Tree): AuditFinding[] {
  const sheets = tree.nodes.filter(
    (node) =>
      SHEET_ROLES.test(node.role ?? "") &&
      node.rect!.y > tree.viewport.height * 0.1 &&
      node.rect!.height < tree.viewport.height * 0.95,
  );
  const found: AuditFinding[] = [];
  for (const node of tree.nodes) {
    const isContent = isTappable(node) || (node.kind === "text" && Boolean(textOf(node).trim()));
    if (!isContent || node.keyboardOwned || node.systemBar || SYSTEM_ROLES.test(node.role ?? "")) {
      continue;
    }
    if (isBackdrop(node, tree.viewport)) continue;
    const rect = node.rect!;
    const ancestors = tree.ancestors(node);
    const sheet = sheets.find((candidate) => ancestors.includes(candidate));
    if (sheet) {
      const share = visibleShare(rect, sheet.rect!);
      if (share < 0.98) {
        found.push(
          finding(
            "cut-off",
            node,
            rect,
            share === 0
              ? `below the sheet's edge at ${Math.round(sheet.rect!.y + sheet.rect!.height)}pt: it needs a scroll`
              : `cut off by the sheet's edge (${Math.round(share * 100)}% shown)`,
          ),
        );
      }
      continue;
    }
    const scroll = ancestors.find(isScrollArea);
    if (scroll) {
      const share = visibleShare(rect, scroll.rect!);
      if (share > 0 && share < 0.98 && singlePage(scroll, tree)) {
        found.push(
          finding(
            "cut-off",
            node,
            rect,
            `cut off by a scroll area that does not scroll (${Math.round(share * 100)}% shown)`,
          ),
        );
      }
      continue;
    }
    if (!isTappable(node)) continue;
    const share = visibleShare(rect, tree.viewport);
    if (share > 0 && share < 0.98) {
      found.push(
        finding(
          "cut-off",
          node,
          rect,
          `cut off by the screen edge (${Math.round(share * 100)}% shown)`,
        ),
      );
    }
  }
  return found;
}

/** Text on screen that still shows a `{placeholder}` its message never filled. */
function placeholders(tree: Tree): AuditFinding[] {
  const matches = tree.all.flatMap((node) => {
    const match = PLACEHOLDER.exec(textOf(node));
    if (!match || /CodeBlock/.test(node.role ?? "")) return [];
    if (!intersect(node.rect!, tree.viewport)) return [];
    return [{ node, text: `{${match[1]}}` }];
  });
  // A container's label repeats its children's text; report only the innermost element.
  const holders = new Set(matches.flatMap(({ node }) => tree.ancestors(node)));
  return matches
    .filter(({ node }) => !holders.has(node))
    .map(({ node, text }) => finding("placeholder", node, node.rect!, `shows "${text}" unfilled`));
}

export function layoutFindings(raw: RawSnapshotData): ReadonlyArray<AuditFinding> {
  const tree = treeOf(raw);
  return [...overlaps(tree), ...cutOffs(tree), ...placeholders(tree)];
}
