import { Fragment, type ReactNode } from "react";

/**
 * Markdown mínimo y seguro para las respuestas del asistente: párrafos, listas, tablas,
 * **negrita** y `código`. Construye nodos de React (nunca HTML crudo) y no genera enlaces.
 */
function inline(text: string, key: string): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /(\*\*[^*]+\*\*|`[^`]+`)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let i = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const tok = m[0];
    out.push(tok.startsWith("**") ? <strong key={`${key}-${i++}`}>{tok.slice(2, -2)}</strong> : <code key={`${key}-${i++}`}>{tok.slice(1, -1)}</code>);
    last = m.index + tok.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

const cells = (line: string) => line.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
const isSeparator = (line: string) => /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(line);

export function Markdown({ text }: { text: string }) {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const blocks: ReactNode[] = [];
  let i = 0;
  let k = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      i++;
      continue;
    }
    // Tabla: fila de encabezado + separador.
    if (line.includes("|") && i + 1 < lines.length && isSeparator(lines[i + 1])) {
      const head = cells(line);
      const rows: string[][] = [];
      i += 2;
      while (i < lines.length && lines[i].includes("|") && lines[i].trim()) rows.push(cells(lines[i++]));
      const key = `t${k++}`;
      blocks.push(
        <div className="asist-md__table" key={key}>
          <table>
            <thead><tr>{head.map((h, j) => <th key={j}>{inline(h, `${key}h${j}`)}</th>)}</tr></thead>
            <tbody>{rows.map((r, ri) => <tr key={ri}>{r.map((c, j) => <td key={j}>{inline(c, `${key}${ri}-${j}`)}</td>)}</tr>)}</tbody>
          </table>
        </div>,
      );
      continue;
    }
    // Listas.
    const bullet = /^\s*[-*•]\s+/;
    const numbered = /^\s*\d+[.)]\s+/;
    if (bullet.test(line) || numbered.test(line)) {
      const ordered = numbered.test(line);
      const re = ordered ? numbered : bullet;
      const items: string[] = [];
      while (i < lines.length && re.test(lines[i])) items.push(lines[i++].replace(re, ""));
      const key = `l${k++}`;
      const lis = items.map((it, j) => <li key={j}>{inline(it, `${key}${j}`)}</li>);
      blocks.push(ordered ? <ol key={key}>{lis}</ol> : <ul key={key}>{lis}</ul>);
      continue;
    }
    // Párrafo (líneas seguidas). Los títulos "#" se muestran en negrita.
    const para: string[] = [];
    while (i < lines.length && lines[i].trim() && !bullet.test(lines[i]) && !numbered.test(lines[i]) && !(lines[i].includes("|") && i + 1 < lines.length && isSeparator(lines[i + 1]))) {
      para.push(lines[i++]);
    }
    const key = `p${k++}`;
    blocks.push(
      <p key={key}>
        {para.map((p, j) => {
          const heading = /^#{1,6}\s+/.test(p);
          const body = inline(p.replace(/^#{1,6}\s+/, ""), `${key}${j}`);
          return (
            <Fragment key={j}>
              {j > 0 ? <br /> : null}
              {heading ? <strong>{body}</strong> : body}
            </Fragment>
          );
        })}
      </p>,
    );
  }
  return <div className="asist-md">{blocks}</div>;
}
