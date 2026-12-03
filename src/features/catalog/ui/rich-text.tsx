import type { ReactNode } from "react";
import { parseInline, parseRichText } from "../rich-text";

/** Texto en línea: negrita, enlaces https y saltos de línea. React escapa todo lo demás. */
function InlineText({ text }: { text: string }) {
  return (
    <>
      {parseInline(text).map((i, n): ReactNode => {
        if (i.t === "br") return <br key={n} />;
        if (i.t === "strong") return <strong key={n}>{i.v}</strong>;
        if (i.t === "link") return <a key={n} href={i.href} target="_blank" rel="noopener noreferrer nofollow" className="link-underline">{i.v}</a>;
        return i.v;
      })}
    </>
  );
}

/**
 * Descripción de producto con formato (ver features/catalog/rich-text.ts). Nunca usa
 * dangerouslySetInnerHTML: el texto se parsea a bloques y se renderiza con elementos React.
 */
export function RichText({ text }: { text: string }) {
  return (
    <>
      {parseRichText(text).map((b, n) => {
        switch (b.type) {
          case "heading":
            return <h2 key={n} className="product__subhead"><InlineText text={b.text} /></h2>;
          case "list":
            return <ul key={n} className="product__list">{b.items.map((li, k) => <li key={k}><InlineText text={li} /></li>)}</ul>;
          case "rule":
            return <hr key={n} className="product__rule" />;
          case "table":
            return (
              <div key={n} className="product__table" role="region" aria-label={b.head?.[0] ? `Tabla: ${b.head.join(", ")}` : "Tabla"} tabIndex={0}>
                <table>
                  {b.head ? (
                    <thead>
                      <tr>{b.head.map((c, k) => <th key={k} scope="col"><InlineText text={c} /></th>)}</tr>
                    </thead>
                  ) : null}
                  <tbody>
                    {b.rows.map((r, k) => (
                      <tr key={k}>
                        {r.map((c, j) => (j === 0 && b.head ? <th key={j} scope="row"><InlineText text={c} /></th> : <td key={j} data-label={b.head && j > 0 ? b.head[j] : undefined}><InlineText text={c} /></td>))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            );
          default:
            return <p key={n}><InlineText text={b.text} /></p>;
        }
      })}
    </>
  );
}
