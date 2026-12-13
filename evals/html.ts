// The small static pages the benchmark writes: a run's contact sheet and the blind comparison.

export const escapeHtml = (text: string) =>
  text.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] ?? c);

/** JSON that can sit inside a <script> element without ending it. */
export const jsonForScript = (value: unknown) => JSON.stringify(value).replace(/</g, "\\u003c");

/** Image paths in a page are relative to the page and written with forward slashes, each part escaped for a URL. */
export const href = (relPath: string) => relPath.split(/[\\/]/).map(encodeURIComponent).join("/");

// The app's paper, graphite and blueprint, without its font: these pages open from disk.
const STYLE = `
  :root { --paper: #f6f5f1; --surface: #fff; --line: #dcdad3; --ink: #1d1f22; --ink-soft: #4d5157; --accent: #1f4fa3; }
  * { box-sizing: border-box; }
  body { margin: 0; padding: 24px 32px 48px; background: var(--paper); color: var(--ink); font: 14px/1.45 system-ui, -apple-system, "Segoe UI", sans-serif; }
  h1 { font-size: 24px; margin: 0 0 4px; } h2 { font-size: 16px; margin: 0 0 8px; }
  .meta { color: var(--ink-soft); font-size: 13px; margin: 0 0 24px; }
  .figures { font-variant-numeric: tabular-nums; }
  section { background: var(--surface); border: 1px solid var(--line); border-radius: 20px; padding: 16px; margin: 0 0 16px; }
  .row { display: grid; grid-template-columns: repeat(auto-fit, minmax(320px, 1fr)); gap: 12px; }
  figure { margin: 0; }
  img { display: block; width: 100%; height: auto; border-radius: 6px; background: var(--line); }
  figcaption { color: var(--ink-soft); font-size: 13px; margin-top: 6px; }
  details { margin-top: 10px; color: var(--ink-soft); font-size: 13px; }
  pre { white-space: pre-wrap; font-size: 12px; }
`;

export function page(title: string, body: string, opts: { style?: string; script?: string } = {}) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>${STYLE}${opts.style ?? ""}</style>
</head>
<body>
${body}
${opts.script ? `<script>\n${opts.script}\n</script>` : ""}
</body>
</html>
`;
}
