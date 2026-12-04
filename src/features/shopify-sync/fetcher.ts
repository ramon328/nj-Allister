import "server-only";
import type { ShopifyCollection, ShopifyProduct } from "./types";

/**
 * Cliente educado de los endpoints públicos de la tienda Shopify original.
 * - Páginas chicas (50), una petición a la vez, pausa entre peticiones.
 * - 429/403/5xx: reintento con espera exponencial (o Retry-After), hasta 5 intentos.
 * - Peticiones condicionales con ETag (If-None-Match → 304): el cron primero pregunta si cambió alguna
 *   página desde la última sincronización completa y, si ninguna cambió, termina sin descargar nada.
 */
export const SHOP_ORIGIN = (process.env.SHOPIFY_STORE_URL || "https://allister-eyewear.com").replace(/\/+$/, "");
const UA = "AllisterSync/1.0 (+https://allister-eyewear.vercel.app)";
const PAGE = 50;
const PAUSE_MS = 700;
const MAX_PAGES = 40;

export class FetchBudgetError extends Error {}

type Got<T> = { status: 200; body: T; etag: string | null } | { status: 304; etag: string | null };

export class ShopifyFetcher {
  requests = 0;
  private last = 0;
  constructor(private deadline: number) {}

  private async pause(ms: number) {
    if (Date.now() + ms > this.deadline) throw new FetchBudgetError("Sin tiempo para seguir consultando Shopify.");
    await new Promise((r) => setTimeout(r, ms));
  }

  async get<T>(path: string, etag?: string | null): Promise<Got<T>> {
    for (let attempt = 0; attempt < 5; attempt++) {
      const wait = this.last + PAUSE_MS - Date.now();
      if (wait > 0) await this.pause(wait);
      this.last = Date.now();
      this.requests++;
      const headers: Record<string, string> = { "user-agent": UA, accept: "application/json" };
      if (etag) headers["if-none-match"] = etag;
      let res: Response;
      try {
        res = await fetch(`${SHOP_ORIGIN}${path}`, { headers, cache: "no-store", signal: AbortSignal.timeout(20_000) });
      } catch (e) {
        if (attempt === 4) throw e;
        await this.pause(2000 * 2 ** attempt);
        continue;
      }
      if (res.status === 304) return { status: 304, etag: etag ?? null };
      if (res.ok) return { status: 200, body: (await res.json()) as T, etag: res.headers.get("etag") };
      if (res.status === 429 || res.status === 403 || res.status >= 500) {
        const ra = Number(res.headers.get("retry-after"));
        await this.pause(Math.min(30_000, Number.isFinite(ra) && ra > 0 ? ra * 1000 : 2000 * 2 ** attempt));
        continue;
      }
      throw new Error(`Shopify respondió ${res.status} en ${path}`);
    }
    throw new Error(`Shopify no respondió tras varios intentos (${path}). Puede estar limitando las consultas: se reintentará en la próxima ejecución.`);
  }

  /** Recorre ?page=1..n hasta una página incompleta. Devuelve también el ETag de cada página. */
  async paged<T>(base: string, key: "products" | "collections") {
    const items: T[] = [];
    const etags: Record<string, string> = {};
    for (let page = 1; page <= MAX_PAGES; page++) {
      const path = `${base}${base.includes("?") ? "&" : "?"}limit=${PAGE}&page=${page}`;
      const r = await this.get<Record<string, T[]>>(path);
      if (r.status !== 200) throw new Error(`Respuesta inesperada de Shopify en ${path}`);
      if (r.etag) etags[path] = r.etag;
      const list = r.body[key] ?? [];
      items.push(...list);
      if (list.length < PAGE) break;
    }
    return { items, etags };
  }

  /** Comprobación rápida: ¿cambió alguna página desde la última sincronización completa? */
  async anyChanged(etags: Record<string, string>): Promise<boolean> {
    const paths = Object.keys(etags);
    if (paths.length === 0) return true;
    for (const path of paths) {
      const r = await this.get<unknown>(path, etags[path]);
      if (r.status !== 304) return true;
    }
    return false;
  }

  products() {
    return this.paged<ShopifyProduct>("/products.json", "products");
  }
  collections() {
    return this.paged<ShopifyCollection>("/collections.json", "collections");
  }
  collectionProducts(handle: string) {
    return this.paged<ShopifyProduct>(`/collections/${encodeURIComponent(handle)}/products.json`, "products");
  }
}
