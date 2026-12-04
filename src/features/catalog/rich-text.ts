/**
 * Descripciones con formato ("texto enriquecido") de los productos.
 *
 * Se guardan como TEXTO (products.description), nunca como HTML: el sitio no inyecta HTML en ningún
 * caso, así que no hay superficie de XSS. El formato es un markdown mínimo que ya usaban las fichas:
 *
 *   ## Subtítulo                 (o ###)
 *   Párrafo. Un salto de línea simple dentro de un párrafo es un <br>.
 *   • Viñeta                     (también "·", "-" o "–" seguidos de espacio)
 *   ______                       separador
 *   | Encabezado | Encabezado |  tabla: todas las líneas empiezan con "|".
 *   | --- | --- |                la línea de guiones marca la primera fila como encabezado.
 *   | Celda | Celda |
 *   **negrita** y [texto](https://enlace) dentro de párrafos, viñetas y celdas.
 *
 * Los bloques se separan con una línea en blanco.
 *
 * `htmlToRichText` convierte el body_html de Shopify a este formato con una lista blanca de
 * etiquetas (p, h1–h6, ul/ol/li, table/thead/tbody/tr/th/td, strong/b, a[href https], br, hr):
 * todo lo demás se descarta conservando solo su texto, y script/style/iframe/svg se eliminan enteros.
 *
 * Puro y sin dependencias: lo usan el servidor (sincronización, PDP) y el navegador (vista previa).
 */

export type Inline = { t: "text"; v: string } | { t: "strong"; v: string } | { t: "link"; v: string; href: string } | { t: "br" };

export type RichBlock =
  | { type: "heading"; text: string }
  | { type: "paragraph"; text: string }
  | { type: "list"; items: string[] }
  | { type: "rule" }
  | { type: "table"; head: string[] | null; rows: string[][] };

const BULLET = /^[•·\-–]\s+/;
const HEADING = /^#{2,3}\s+/;
const RULE = /^[_\-–—=\s]{6,}$/;
const TABLE_SEP = /^\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?$/;

const isBullet = (line: string) => BULLET.test(line);
const isTableBlock = (lines: string[]) => lines.length > 0 && lines.every((l) => l.startsWith("|"));

function splitRow(line: string): string[] {
  const inner = line.trim().replace(/^\|/, "").replace(/\|$/, "");
  return inner.split("|").map((c) => c.trim());
}

function parseTable(lines: string[]): RichBlock | null {
  let head: string[] | null = null;
  let body = lines;
  if (lines.length >= 2 && TABLE_SEP.test(lines[1])) {
    head = splitRow(lines[0]);
    body = lines.slice(2);
  }
  const rows = body.filter((l) => !TABLE_SEP.test(l)).map(splitRow).filter((r) => r.some(Boolean));
  if (!head && rows.length === 0) return null;
  const cols = Math.max(head?.length ?? 0, ...rows.map((r) => r.length));
  const pad = (r: string[]) => [...r, ...Array<string>(Math.max(0, cols - r.length)).fill("")];
  return { type: "table", head: head ? pad(head) : null, rows: rows.map(pad) };
}

/** Texto → bloques. Tolera las descripciones antiguas (viñetas sueltas, subtítulos implícitos). */
export function parseRichText(text: string | null | undefined): RichBlock[] {
  if (!text) return [];
  const raw = text
    .replace(/\r\n?/g, "\n")
    .split(/\n[ \t ]*\n+/)
    .map((b) =>
      b
        .split("\n")
        .map((l) => l.replace(/[ \t ]+/g, " ").trim())
        .filter(Boolean),
    )
    .filter((lines) => lines.length > 0);

  const out: RichBlock[] = [];
  let list: string[] = [];
  const flush = () => {
    if (list.length) out.push({ type: "list", items: list });
    list = [];
  };
  raw.forEach((lines, n) => {
    if (isTableBlock(lines)) {
      flush();
      const t = parseTable(lines);
      if (t) out.push(t);
      return;
    }
    if (lines.every(isBullet)) {
      list.push(...lines.map((l) => l.replace(BULLET, "")));
      return;
    }
    if (isBullet(lines[0])) {
      // Viñeta con líneas de continuación (formato antiguo): un solo ítem.
      list.push(lines.join(" ").replace(BULLET, ""));
      return;
    }
    flush();
    const b = lines.join("\n");
    if (lines.length === 1 && RULE.test(b)) {
      out.push({ type: "rule" });
      return;
    }
    if (lines.length === 1 && HEADING.test(b)) {
      out.push({ type: "heading", text: b.replace(HEADING, "") });
      return;
    }
    // Título corto sin puntuación final seguido de viñetas = subtítulo (fichas antiguas).
    const next = raw[n + 1];
    if (lines.length === 1 && b.length <= 60 && !/[.:;!?]$/.test(b) && next && isBullet(next[0])) {
      out.push({ type: "heading", text: b });
      return;
    }
    out.push({ type: "paragraph", text: b });
  });
  flush();
  return out;
}

const SAFE_HREF = /^https:\/\/[^\s<>"'()]+$/;

/** **negrita**, [texto](https://…) y saltos de línea. Cualquier otra cosa es texto literal. */
export function parseInline(text: string): Inline[] {
  const out: Inline[] = [];
  const re = /\*\*([^*\n]+?)\*\*|\[([^\]\n]+)\]\(([^)\s]+)\)|\n/g;
  let last = 0;
  let m: RegExpExecArray | null;
  const push = (v: string) => {
    if (v) out.push({ t: "text", v });
  };
  while ((m = re.exec(text))) {
    push(text.slice(last, m.index));
    if (m[0] === "\n") out.push({ t: "br" });
    else if (m[1] !== undefined) out.push({ t: "strong", v: m[1] });
    else if (m[2] !== undefined && SAFE_HREF.test(m[3])) out.push({ t: "link", v: m[2], href: m[3] });
    else push(m[0]);
    last = re.lastIndex;
  }
  push(text.slice(last));
  return out;
}

/* ------------------------------------------------------------------------------------------------
   HTML (Shopify) → texto enriquecido
   ---------------------------------------------------------------------------------------------- */

const ENTITIES: Record<string, string> = {
  nbsp: " ", amp: "&", quot: '"', apos: "'", lt: "<", gt: ">",
  aacute: "á", eacute: "é", iacute: "í", oacute: "ó", uacute: "ú", ntilde: "ñ", uuml: "ü",
  Aacute: "Á", Eacute: "É", Iacute: "Í", Oacute: "Ó", Uacute: "Ú", Ntilde: "Ñ", Uuml: "Ü",
  iexcl: "¡", iquest: "¿", ndash: "–", mdash: "—", hellip: "…", laquo: "«", raquo: "»",
  ldquo: "“", rdquo: "”", lsquo: "‘", rsquo: "’", deg: "°", ordm: "º", ordf: "ª", middot: "·",
  bull: "•", times: "×", reg: "®", copy: "©", trade: "™", euro: "€",
};

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e.startsWith("#")) {
      const cp = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(cp) && cp > 0 && cp < 0x110000 ? String.fromCodePoint(cp) : "";
    }
    return ENTITIES[e] ?? m;
  });
}

const BLOCK_TAGS = new Set(["p", "div", "section", "article", "blockquote", "header", "footer", "figure", "figcaption"]);
const HEAD_TAGS = new Set(["h1", "h2", "h3", "h4", "h5", "h6"]);

export type HtmlToRichOptions = {
  /** Secciones (por el texto del subtítulo) que se omiten enteras hasta el siguiente subtítulo. */
  dropSections?: RegExp[];
};

/** Limpia el texto de una línea: espacios, negritas vacías y marcadores sueltos. */
function tidyInline(s: string): string {
  return s
    .replace(/[ \t ]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\*\*\s*\*\*/g, "")
    .trim();
}

export function htmlToRichText(html: string | null | undefined, opts: HtmlToRichOptions = {}): string {
  const src = (html ?? "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<(script|style|noscript|template|iframe|svg|object|head|title|video|audio|select|textarea)\b[\s\S]*?<\/\1\s*>/gi, "")
    .replace(/<(meta|link|input|source)\b[^>]*>/gi, "");

  const blocks: string[] = [];
  let buf = "";
  let kind: "p" | "h" | "li" = "p";
  type Row = { cells: string[]; head: boolean };
  let table: Row[] | null = null;
  let row: Row | null = null;
  let cell: string | null = null;
  let thead = false;
  const marks: { tag: "strong" | "a"; inCell: boolean; at: number; href?: string | null }[] = [];

  const write = (s: string) => {
    if (cell !== null) cell += s;
    else buf += s;
  };
  const target = () => (cell !== null ? cell : buf);
  const setTarget = (v: string) => {
    if (cell !== null) cell = v;
    else buf = v;
  };

  const flush = () => {
    marks.length = 0;
    const t = tidyInline(buf);
    buf = "";
    const k = kind;
    kind = "p";
    if (!t) return;
    if (k === "h") {
      blocks.push(`## ${t.replace(/\*\*/g, "").replace(/\n+/g, " ")}`);
      return;
    }
    if (k === "li") {
      blocks.push(`• ${t.replace(/\n+/g, " ")}`);
      return;
    }
    // Párrafo entero en negrita y corto, sin punto final: es un subtítulo (editor de Shopify).
    const bold = t.match(/^\*\*([^*]+)\*\*$/);
    if (bold && bold[1].length <= 80 && !/[.;,]$/.test(bold[1])) {
      blocks.push(`## ${bold[1].replace(/:$/, "")}`);
      return;
    }
    blocks.push(t);
  };

  const closeMark = (tag: "strong" | "a") => {
    const i = marks.map((m) => m.tag).lastIndexOf(tag);
    if (i === -1) return;
    const m = marks.splice(i)[0];
    if (m.inCell !== (cell !== null)) return;
    const cur = target();
    if (m.at > cur.length) return;
    const inner = cur.slice(m.at);
    const trimmed = inner.trim();
    if (!trimmed) return;
    const lead = inner.match(/^\s*/)?.[0] ?? "";
    const trail = inner.match(/\s*$/)?.[0] ?? "";
    let rep = trimmed;
    if (tag === "strong") rep = trimmed.includes("**") ? trimmed : `**${trimmed}**`;
    else if (m.href && SAFE_HREF.test(m.href)) rep = `[${trimmed.replace(/[[\]]/g, "")}](${m.href})`;
    setTarget(cur.slice(0, m.at) + lead + rep + trail);
  };

  const re = /<(\/?)([a-zA-Z][a-zA-Z0-9]*)\b([^>]*)>|([^<]+)|</g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(src))) {
    if (m[4] !== undefined || m[0] === "<") {
      const text = decodeEntities(m[4] ?? "<").replace(/[\s ]+/g, " ");
      if (table && cell === null) continue; // espacios entre filas/celdas
      write(text);
      continue;
    }
    const closing = m[1] === "/";
    const tag = m[2].toLowerCase();
    const attrs = m[3] ?? "";
    if (tag === "br") {
      write("\n");
      continue;
    }
    if (tag === "hr") {
      if (!table) {
        flush();
        blocks.push("______");
      }
      continue;
    }
    if (tag === "table") {
      if (!closing) {
        flush();
        table = [];
      } else if (table) {
        if (cell !== null && row) row.cells.push(cell);
        if (row) table.push(row);
        cell = null;
        row = null;
        const md = tableToRich(table);
        if (md) blocks.push(md);
        table = null;
        thead = false;
      }
      continue;
    }
    if (table) {
      if (tag === "thead") thead = !closing;
      else if (tag === "tr") {
        if (!closing) {
          if (row) table.push(row);
          row = { cells: [], head: thead };
        } else if (row) {
          if (cell !== null) row.cells.push(cell);
          cell = null;
          table.push(row);
          row = null;
        }
      } else if (tag === "td" || tag === "th") {
        if (!closing) {
          if (!row) row = { cells: [], head: thead };
          if (cell !== null) row.cells.push(cell);
          cell = "";
          if (tag === "td") row.head = row.head && thead;
          else if (row.cells.length === 0 && !thead) row.head = true;
        } else if (row && cell !== null) {
          row.cells.push(cell);
          cell = null;
        }
      } else if (tag === "strong" || tag === "b") {
        if (!closing) marks.push({ tag: "strong", inCell: cell !== null, at: target().length });
        else closeMark("strong");
      } else if (tag === "a") {
        if (!closing) marks.push({ tag: "a", inCell: cell !== null, at: target().length, href: hrefOf(attrs) });
        else closeMark("a");
      } else if (cell !== null && (tag === "p" || tag === "div" || tag === "li") && closing) {
        write(" ");
      }
      continue;
    }
    if (BLOCK_TAGS.has(tag) || tag === "ul" || tag === "ol") {
      flush();
      continue;
    }
    if (HEAD_TAGS.has(tag)) {
      flush();
      if (!closing) kind = "h";
      continue;
    }
    if (tag === "li") {
      flush();
      if (!closing) kind = "li";
      continue;
    }
    if (tag === "strong" || tag === "b") {
      if (!closing) marks.push({ tag: "strong", inCell: false, at: buf.length });
      else closeMark("strong");
      continue;
    }
    if (tag === "a") {
      if (!closing) marks.push({ tag: "a", inCell: false, at: buf.length, href: hrefOf(attrs) });
      else closeMark("a");
      continue;
    }
    // span, em, i, u, img, etc.: se descarta la etiqueta, se conserva el texto.
  }
  if (table) {
    if (cell !== null && row) row.cells.push(cell);
    if (row) table.push(row);
    const md = tableToRich(table);
    if (md) blocks.push(md);
  }
  flush();

  const drop = opts.dropSections ?? [];
  const out: string[] = [];
  let skipping = false;
  for (const b of blocks) {
    if (b.startsWith("## ")) skipping = drop.some((r) => r.test(b.slice(3)));
    if (!skipping) out.push(b);
  }
  return out.join("\n\n").trim();
}

function hrefOf(attrs: string): string | null {
  const m = attrs.match(/\bhref\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))/i);
  const v = decodeEntities(m?.[2] ?? m?.[3] ?? m?.[4] ?? "").trim();
  return SAFE_HREF.test(v) ? v : null;
}

function tableToRich(rows: { cells: string[]; head: boolean }[]): string | null {
  const clean = rows
    .map((r) => ({ head: r.head, cells: r.cells.map((c) => tidyInline(c).replace(/\n+/g, " ").replace(/\|/g, "/")) }))
    .filter((r) => r.cells.some(Boolean));
  if (!clean.length) return null;
  const cols = Math.max(...clean.map((r) => r.cells.length));
  const line = (cells: string[]) => `| ${[...cells, ...Array<string>(cols - cells.length).fill("")].join(" | ")} |`;
  const [first, ...rest] = clean;
  if (first.head) return [line(first.cells), `| ${Array<string>(cols).fill("---").join(" | ")} |`, ...rest.map((r) => line(r.cells))].join("\n");
  return clean.map((r) => line(r.cells)).join("\n");
}

/** Texto plano (SEO, feeds): sin marcas de formato ni separadores de tabla. */
export function richTextToPlain(text: string | null | undefined): string {
  return parseRichText(text)
    .map((b) => {
      const strip = (s: string) => parseInline(s).map((i) => (i.t === "br" ? " " : i.v)).join("");
      if (b.type === "heading" || b.type === "paragraph") return strip(b.text);
      if (b.type === "list") return b.items.map(strip).join(". ");
      if (b.type === "table") return [b.head, ...b.rows].filter((r): r is string[] => Boolean(r)).map((r) => r.map(strip).filter(Boolean).join(": ")).join(". ");
      return "";
    })
    .filter(Boolean)
    .join(" ")
    .replace(/\.{2,}/g, ".")
    .replace(/\s+/g, " ")
    .trim();
}
