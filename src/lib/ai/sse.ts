/**
 * Parser incremental de Server-Sent Events (solo los campos `data:`).
 * Puro y sin dependencias: lo usan el cliente de DeepSeek (servidor) y la burbuja del panel (navegador).
 */
export class SseParser {
  private buffer = "";

  /** Agrega un trozo de texto y devuelve los `data` de los eventos completos. */
  push(chunk: string): string[] {
    this.buffer += chunk;
    const out: string[] = [];
    // Un evento termina con una línea en blanco (\n\n, \r\n\r\n o \r\r).
    let idx: number;
    while ((idx = this.buffer.search(/\r\n\r\n|\n\n|\r\r/)) !== -1) {
      const raw = this.buffer.slice(0, idx);
      const sep = this.buffer.slice(idx).match(/^(\r\n\r\n|\n\n|\r\r)/)?.[0].length ?? 2;
      this.buffer = this.buffer.slice(idx + sep);
      const data = SseParser.dataOf(raw);
      if (data !== null) out.push(data);
    }
    return out;
  }

  /** Lo que quede en el buffer al cerrar el stream (evento final sin línea en blanco). */
  flush(): string[] {
    const rest = this.buffer;
    this.buffer = "";
    const data = SseParser.dataOf(rest);
    return data === null ? [] : [data];
  }

  private static dataOf(raw: string): string | null {
    const lines = raw.split(/\r\n|\n|\r/).filter((l) => l.startsWith("data:"));
    if (!lines.length) return null; // comentarios (": keep-alive") u otros campos
    return lines.map((l) => l.slice(5).replace(/^ /, "")).join("\n");
  }
}

/** Serializa un evento SSE con un payload JSON. */
export function sseEvent(payload: unknown): string {
  return `data: ${JSON.stringify(payload)}\n\n`;
}
