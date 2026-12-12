// oxlint-disable effecttsgo/node-builtin-import -- writes the run's output folder.
/**
 * The screen check's output contract: review.html, changes.tsv, audit.json and an empty
 * marks.tsv. Firstmate reads these by name and column, so a change here is a change to the
 * contract in fork/README.md, "Phone screen check".
 */
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import type { AuditFinding } from "../mobile-audit/diff.ts";
import type { Box } from "./pixels.ts";

export interface ShotRow {
  readonly screen: string;
  readonly state: string;
  readonly theme: "light" | "dark";
  readonly title: string;
  /** Paths relative to the output folder; absent when that side could not be captured. */
  readonly beforePng?: string;
  readonly afterPng?: string;
  readonly changedPixels: number;
  readonly boxes: ReadonlyArray<Box>;
  readonly masks: ReadonlyArray<Box>;
  readonly width: number;
  readonly height: number;
  readonly error?: string;
}

export interface AuditRow {
  readonly screen: string;
  readonly state: string;
  readonly theme: "light" | "dark";
  readonly kind: string;
  readonly rect: AuditFinding["rect"];
  readonly label: string | undefined;
  readonly detail: string;
  readonly new_vs_main: boolean;
}

export const MARKS_HEADER = "screen\tstate\ttheme\tverdict\tnote\n";

const escapeHtml = (text: string) =>
  text.replace(
    /[&<>"']/g,
    (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!,
  );

const tsvCell = (value: string | number) => String(value).replace(/[\t\n]/g, " ");

function figure(input: {
  readonly label: string;
  readonly png: string | undefined;
  readonly row: ShotRow;
  readonly findings: ReadonlyArray<AuditRow>;
  readonly pixelDensity: number;
}) {
  const { row } = input;
  if (!input.png) {
    return `<figure class="missing"><figcaption>${input.label}</figcaption><p>Not captured${row.error ? `: ${escapeHtml(row.error)}` : ""}</p></figure>`;
  }
  const rects = [
    ...row.masks.map(
      (box) =>
        `<rect class="mask" x="${box.x}" y="${box.y}" width="${box.width}" height="${box.height}"/>`,
    ),
    ...row.boxes.map(
      (box) =>
        `<rect class="change" x="${box.x}" y="${box.y}" width="${box.width}" height="${box.height}"/>`,
    ),
    ...input.findings.flatMap((finding) =>
      finding.rect
        ? [
            `<rect class="finding${finding.new_vs_main ? " new" : ""}" x="${finding.rect.x * input.pixelDensity}" y="${finding.rect.y * input.pixelDensity}" width="${finding.rect.width * input.pixelDensity}" height="${finding.rect.height * input.pixelDensity}"><title>${escapeHtml(`${finding.kind}: ${finding.detail}`)}</title></rect>`,
          ]
        : [],
    ),
  ].join("");
  return `<figure><figcaption>${input.label}</figcaption><div class="shot"><img src="${escapeHtml(input.png)}" alt="${input.label}" loading="lazy"><svg viewBox="0 0 ${row.width} ${row.height}" preserveAspectRatio="none">${rects}</svg></div></figure>`;
}

function reviewHtml(input: {
  readonly before: string;
  readonly after: string;
  readonly rows: ReadonlyArray<ShotRow>;
  readonly audit: ReadonlyArray<AuditRow>;
  readonly pixelDensity: number;
  readonly notes: ReadonlyArray<string>;
}) {
  const changed = input.rows.filter((row) => row.changedPixels > 0).length;
  const newFindings = input.audit.filter((finding) => finding.new_vs_main).length;
  const sections = input.rows
    .map((row) => {
      const findings = input.audit.filter(
        (finding) =>
          finding.screen === row.screen &&
          finding.state === row.state &&
          finding.theme === row.theme,
      );
      const id = `${row.screen}-${row.state}-${row.theme}`;
      const status =
        row.error && (!row.beforePng || !row.afterPng)
          ? `<span class="tag error">not captured</span>`
          : row.changedPixels > 0
            ? `<span class="tag changed">${row.changedPixels.toLocaleString("en")} pixels changed</span>`
            : `<span class="tag same">no change</span>`;
      const list = findings.length
        ? `<ul>${findings.map((finding) => `<li class="${finding.new_vs_main ? "new" : ""}">${finding.new_vs_main ? "<b>New</b> " : ""}${escapeHtml(finding.kind)}: ${escapeHtml(finding.detail)}</li>`).join("")}</ul>`
        : "";
      return `<section id="${escapeHtml(id)}" class="${row.changedPixels > 0 ? "is-changed" : "is-same"}"><h2>${escapeHtml(row.title)} <small>${escapeHtml(row.screen)} · ${escapeHtml(row.state)} · ${row.theme}</small> ${status}</h2>${list}<div class="pair">${figure({ label: "Before", png: row.beforePng, row, findings: [], pixelDensity: input.pixelDensity })}${figure({ label: "After", png: row.afterPng, row, findings, pixelDensity: input.pixelDensity })}</div></section>`;
    })
    .join("\n");
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Screen check</title>
<style>
:root { color-scheme: light dark; --bg: #fff; --fg: #111; --muted: #666; --line: #ddd; --change: #e11d48; --finding: #f59e0b; --new: #dc2626; --mask: #64748b; }
@media (prefers-color-scheme: dark) { :root { --bg: #111; --fg: #eee; --muted: #999; --line: #333; } }
body { margin: 0; padding: 16px; background: var(--bg); color: var(--fg); font: 15px/1.4 system-ui, sans-serif; }
header { margin-bottom: 16px; }
h1 { font-size: 20px; margin: 0 0 4px; }
h2 { font-size: 16px; margin: 0 0 8px; }
h2 small { color: var(--muted); font-weight: normal; }
code, small { overflow-wrap: anywhere; }
section { border-top: 1px solid var(--line); padding: 16px 0; }
.pair { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; max-width: 900px; }
figure { margin: 0; }
figcaption { color: var(--muted); font-size: 13px; margin-bottom: 4px; }
.shot { position: relative; }
.shot img { display: block; width: 100%; height: auto; border: 1px solid var(--line); }
.shot svg { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; }
rect { fill: none; stroke-width: 6; }
rect.change { stroke: var(--change); }
rect.mask { stroke: var(--mask); stroke-dasharray: 12 8; stroke-width: 3; }
rect.finding { stroke: var(--finding); }
rect.finding.new { stroke: var(--new); stroke-width: 9; }
.tag { font-size: 12px; padding: 2px 8px; border-radius: 99px; font-weight: normal; white-space: nowrap; }
.tag.changed { background: var(--change); color: #fff; }
.tag.same { border: 1px solid var(--line); color: var(--muted); }
.tag.error { background: var(--mask); color: #fff; }
li.new { color: var(--new); }
label { display: inline-flex; gap: 6px; align-items: center; }
body.only-changed section.is-same { display: none; }
.legend span { margin-right: 12px; }
</style>
</head>
<body>
<header>
<h1>Screen check</h1>
<p>Before <code>${escapeHtml(input.before)}</code>, after <code>${escapeHtml(input.after)}</code>. ${changed} of ${input.rows.length} pictures changed; ${newFindings} new layout finding${newFindings === 1 ? "" : "s"}.</p>
<p class="legend"><span style="color: var(--change)">■ changed pixels</span><span style="color: var(--finding)">■ layout finding</span><span style="color: var(--new)">■ new finding</span><span style="color: var(--mask)">▭ ignored: time or motion</span></p>
${input.notes.map((note) => `<p>${escapeHtml(note)}</p>`).join("\n")}
<label><input type="checkbox" id="only-changed"> Only changed pictures</label>
</header>
${sections}
<script>
const box = document.getElementById("only-changed");
box.addEventListener("change", () => document.body.classList.toggle("only-changed", box.checked));
</script>
</body>
</html>
`;
}

export function writeOutputs(input: {
  readonly out: string;
  readonly before: string;
  readonly after: string;
  readonly rows: ReadonlyArray<ShotRow>;
  readonly audit: ReadonlyArray<AuditRow>;
  readonly pixelDensity: number;
  readonly notes: ReadonlyArray<string>;
}) {
  NodeFS.mkdirSync(input.out, { recursive: true });
  const header = ["screen", "state", "theme", "changed_pixels", "before_png", "after_png"];
  const tsv = [
    header.join("\t"),
    ...input.rows.map((row) =>
      [row.screen, row.state, row.theme, row.changedPixels, row.beforePng ?? "", row.afterPng ?? ""]
        .map(tsvCell)
        .join("\t"),
    ),
  ];
  NodeFS.writeFileSync(NodePath.join(input.out, "changes.tsv"), `${tsv.join("\n")}\n`);
  NodeFS.writeFileSync(
    NodePath.join(input.out, "audit.json"),
    `${JSON.stringify(input.audit, null, 2)}\n`,
  );
  NodeFS.writeFileSync(NodePath.join(input.out, "marks.tsv"), MARKS_HEADER);
  NodeFS.writeFileSync(NodePath.join(input.out, "review.html"), reviewHtml(input));
}
