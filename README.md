# csl-node

A small HTTP service that formats citations and bibliographies with [Citation Style Language](https://citationstyles.org/) (CSL) styles. It is used by the [Paipyro](https://paipyro.com) academic publishing platform to render in-text citations and reference lists for published articles.

The service wraps [citation.js](https://citation.js.org/), which runs the [citeproc-js](https://github.com/Juris-M/citeproc-js) citation processor in the same process. citeproc-js is dual-licensed (CPAL 1.0 or later, or AGPL 3.0 or later). Paipyro uses it under the AGPL, so this connector code is published under the GNU Affero General Public License as well.

This repository contains the source code of the version running in production.

## Endpoints

| Method | Path | Body | Response |
|---|---|---|---|
| `GET` | `/health` | — | `{ status, styles }` |
| `POST` | `/format` | `{ items: CSL-JSON[], style }` | `{ html, entries: [{ id, html }], style }` |
| `POST` | `/render` | `{ items: CSL-JSON[], clusters: [[{ id, locator?, label? }]], style }` | `{ style, numeric, clusters: [{ html, bare } \| null], entries: [{ id, label, html }] }` |

Styles: `vancouver`, `apa` (built into citation.js), `ieee`, `ama`, `chicago` (author-date; loaded from `styles/`). Unknown style names fall back to `vancouver`.

## Running

```sh
npm ci --omit=dev
node server.mjs          # listens on :3040 (PORT to override)
```

or with Docker:

```sh
docker build -t csl-node .
docker run --rm -p 3040:3040 csl-node
```

## Licences

- **Code** (`server.mjs`, `Dockerfile`, `package.json`): GNU Affero General Public License v3.0 or later. See [LICENSE](LICENSE).
- **Citation styles** (`styles/*.csl`): taken from the [CSL styles repository](https://github.com/citation-style-language/styles). They are licensed under the [Creative Commons Attribution-ShareAlike 3.0 License](https://creativecommons.org/licenses/by-sa/3.0/), with each style's authors and contributors credited in its `<info>` block.
- **Dependencies**: see `package-lock.json`; citation.js is MIT-licensed and citeproc-js is used under the AGPL as described above.
