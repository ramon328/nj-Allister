/** Objeto JSON-LD (schema.org). */
export type JsonLdObject = { [key: string]: JsonLdValue };
type JsonLdValue = string | number | boolean | null | undefined | JsonLdObject | JsonLdValue[];

/**
 * JSON seguro dentro de <script>: escapa `<`, `>`, `&` y los separadores de línea U+2028/U+2029,
 * así un texto del catálogo con "</script>" no puede cerrar la etiqueta.
 */
export function serializeJsonLd(data: JsonLdObject | JsonLdObject[]): string {
  return JSON.stringify(data)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

export function JsonLd({ data }: { data: JsonLdObject | JsonLdObject[] }) {
  return <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: serializeJsonLd(data) }} />;
}
