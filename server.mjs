import http from "node:http";
import { readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { Cite, plugins } from "@citation-js/core";
import "@citation-js/plugin-csl";

const __dirname = dirname(fileURLToPath(import.meta.url));
const STYLES_DIR = join(__dirname, "styles");

const FILE_STYLES = {
  ieee: "ieee.csl",
  ama: "american-medical-association.csl",
  chicago: "chicago-author-date.csl",
};
const BUILTIN_STYLES = new Set(["vancouver", "apa"]);
const DEFAULT_STYLE = "vancouver";

const cslConfig = plugins.config.get("@csl");
for (const [key, file] of Object.entries(FILE_STYLES)) {
  const path = join(STYLES_DIR, file);
  if (existsSync(path)) {
    cslConfig.templates.add(key, readFileSync(path, "utf-8"));
    console.log(`CSL style registered: ${key} (${file})`);
  } else {
    console.warn(`CSL style file missing: ${path}`);
  }
}

function resolveTemplate(style) {
  const s = (style || DEFAULT_STYLE).toLowerCase();
  if (BUILTIN_STYLES.has(s)) return s;
  if (FILE_STYLES[s]) return s;
  return DEFAULT_STYLE;
}

function renderBibliography(items, style) {
  const template = resolveTemplate(style);
  const cite = new Cite(items);

  const html = cite.format("bibliography", { format: "html", template });

  const entries = items.map((it) => {
    const one = new Cite([it]);
    return { id: it.id, html: one.format("bibliography", { format: "html", template }) };
  });

  return { html, entries, style: template };
}

function isNumeric(template) {
  const xml = String(cslConfig.templates.get(template) || "");
  const citation = xml.match(/<citation[\s\S]*?<\/citation>/);
  return !!citation && /variable="citation-number"/.test(citation[0]);
}

const ENTRY_LABEL = /<div class="csl-left-margin">([\s\S]*?)<\/div>/;
const ENTRY_TEXT = /<div class="csl-right-inline">([\s\S]*?)<\/div>/;
const ENTRY_WHOLE = /<div class="csl-entry">([\s\S]*?)<\/div>\s*$/;

function renderArticle(items, clusters, style) {
  const template = resolveTemplate(style);
  const engine = cslConfig.engine(items, template, "en-US", "html");
  engine.updateItems(items.map((it) => it.id));
  const known = new Set(items.map((it) => it.id));
  const one = (cites) => engine.makeCitationCluster(cites);
  const out = clusters.map((cluster) => {
    try {
      if (!Array.isArray(cluster) || cluster.length === 0 || cluster.some((c) => !known.has(c?.id))) return null;
      const cites = cluster.map((c) => (c.locator ? { id: c.id, locator: String(c.locator), label: c.label || "page" } : { id: c.id }));
      return { html: one(cites), bare: one(cites.map((c) => ({ id: c.id }))) };
    } catch {
      return null;
    }
  });
  const [meta, bib] = engine.makeBibliography();
  const entries = meta.entry_ids.map((ids, i) => {
    const h = bib[i] || "";
    const label = h.match(ENTRY_LABEL)?.[1]?.trim() ?? null;
    const text = (h.match(ENTRY_TEXT) ?? h.match(ENTRY_WHOLE))?.[1]?.trim() ?? h.trim();
    return { id: ids[0], label, html: text };
  });
  return { style: template, numeric: isNumeric(template), clusters: out, entries };
}

for (const s of [...BUILTIN_STYLES, ...Object.keys(FILE_STYLES)]) {
  try {
    renderArticle([{ id: "isinma", type: "article-journal", title: "x", author: [{ family: "A", given: "B" }], issued: { "date-parts": [[2000]] } }],
      [[{ id: "isinma" }]], s);
  } catch (e) {
    console.warn(`CSL warm-up failed: ${s}: ${e.message || e}`);
  }
}

const server = http.createServer((req, res) => {
  if (req.method === "GET" && req.url === "/health") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ status: "ok", styles: [...BUILTIN_STYLES, ...Object.keys(FILE_STYLES)] }));
    return;
  }

  if (req.method === "POST" && req.url === "/format") {
    let body = "";
    req.on("data", (c) => { body += c; });
    req.on("end", () => {
      try {
        const { items, style } = JSON.parse(body);
        if (!Array.isArray(items)) throw new Error("items must be an array of CSL-JSON");
        const result = renderBibliography(items, style);
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify(result));
      } catch (e) {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: String(e.message || e) }));
      }
    });
    return;
  }

  if (req.method === "POST" && req.url === "/render") {
    let body = "";
    req.on("data", (c) => { body += c; });
    req.on("end", () => {
      try {
        const { items, clusters, style } = JSON.parse(body);
        if (!Array.isArray(items)) throw new Error("items must be an array of CSL-JSON");
        const result = renderArticle(items, Array.isArray(clusters) ? clusters : [], style);
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify(result));
      } catch (e) {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: String(e.message || e) }));
      }
    });
    return;
  }

  res.writeHead(404, { "Content-Type": "application/json" });
  res.end(JSON.stringify({ error: "not found" }));
});

const PORT = process.env.PORT || 3040;
server.listen(PORT, () => console.log(`csl-node listening on :${PORT}`));
