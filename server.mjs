// CSL render microservice (galley D5).
// POST /format { items: CSL-JSON[], style: "vancouver"|"apa"|"ieee"|"ama"|"chicago" }
//   → { html: "<div>...</div>", entries: [{ id, html }] }
// Renders a journal-styled bibliography via citation.js (citeproc engine).
// POST /render { items: CSL-JSON[] (yazarın numara sırası), clusters: [[{ id, locator?, label? }]], style }
//   → { style, numeric, clusters: [{ html, bare } | null], entries: [{ id, label, html }] (stilin kaynakça sırası) }
// 📚 G1 (31 Eki 2026): metin içi atıf + kaynakça AYNI citeproc motorundan — stil metin içini de değiştirir (IEEE [1], Vancouver (1),
// AMA üst simge, APA (Oke, 1982), Chicago (Oke 1982)). `bare` = sayfa eki olmadan aynı küme (C# numarayı sayfa rakamından ayırır).
//
// vancouver + apa ship with @citation-js/plugin-csl; ieee/ama/chicago load from styles/*.csl.

import http from "node:http";
import { readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { Cite, plugins } from "@citation-js/core";
import "@citation-js/plugin-csl";

const __dirname = dirname(fileURLToPath(import.meta.url));
const STYLES_DIR = join(__dirname, "styles");

// Map our style keys → citation.js template names. Built-ins use their own name;
// file-backed styles are registered under the same key from styles/<file>.csl.
const FILE_STYLES = {
  ieee: "ieee.csl",
  ama: "american-medical-association.csl",
  chicago: "chicago-author-date.csl",
};
const BUILTIN_STYLES = new Set(["vancouver", "apa"]);
const DEFAULT_STYLE = "vancouver";

// Register file-backed CSL styles once at startup.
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
  return DEFAULT_STYLE; // unknown → safe fallback
}

function renderBibliography(items, style) {
  const template = resolveTemplate(style);
  const cite = new Cite(items);

  // Whole-list HTML (citeproc wraps each entry in <div class="csl-entry">).
  const html = cite.format("bibliography", { format: "html", template });

  // Per-entry HTML keyed by id, so the caller can attach #ref-N anchors + links.
  const entries = items.map((it) => {
    const one = new Cite([it]);
    return { id: it.id, html: one.format("bibliography", { format: "html", template }) };
  });

  return { html, entries, style: template };
}

// Numaralı stil = <citation> düzeni citation-number basar (Vancouver/IEEE/AMA). Yazar-yıl (APA/Chicago) basmaz → kaynakça alfabetik, numarasız.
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
  // citation.js motoru stil+dil başına ÖNBELLEKLER (ilk kurulum Chicago'da ~1 sn, sonra ~0,1 sn); updateItems kaydı her istekte sıfırlar.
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
      return null; // tek küme bozuksa yalnız o küme eski biçimde kalır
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

// İlk isteği yavaşlatmasın: her stilin motoru açılışta bir kez kurulur.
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
