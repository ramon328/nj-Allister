import { test, expect } from "@playwright/test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { htmlToRichText, parseInline, parseRichText, richTextToPlain } from "@/features/catalog/rich-text";
import { RichText } from "@/features/catalog/ui/rich-text";
import { plainText } from "@/features/seo/constants";
import { decide, DROP_SECTIONS, hashValue, imageKey, LEGACY_BASELINE_AT, ourHashes, planCollection, planProduct, planRemoval, shortName, sourceHashes, type ImageResolver, type ProductLike } from "@/features/shopify-sync/shared";
import type { ShopifyCollection, ShopifyProduct } from "@/features/shopify-sync/types";

/** Descripciones con tabla (sanitizado + render) y detección de cambios de la sincronización con Shopify. */
test.skip(({ isMobile }) => isMobile, "Prueba sin navegador: basta una vez.");

const TABLE_HTML = `<h3>Guía rápida</h3><p>Compara:</p><table>
<thead><tr><th scope="col">Tipo de lente</th><th scope="col">Función principal</th></tr></thead>
<tbody>
<tr><td>Teñido</td><td>Reduce la cantidad de luz visible.</td></tr>
<tr><td>Polarizado</td><td>Ayuda a reducir reflejos del agua o el pavimento.</td></tr>
<tr><td>Antirreflejo</td><td>Reduce reflejos sobre la superficie del lente.</td></tr>
<tr><td>Espejado</td><td>Refleja parte de la luz que llega al lente.</td></tr>
</tbody></table><p>Estas características pueden combinarse.</p>`;

test.describe("htmlToRichText (lista blanca)", () => {
  test("convierte la tabla de Shopify con encabezado", () => {
    const t = htmlToRichText(TABLE_HTML);
    expect(t).toContain("## Guía rápida");
    expect(t).toContain("| Tipo de lente | Función principal |\n| --- | --- |\n| Teñido | Reduce la cantidad de luz visible. |");
    const table = parseRichText(t).find((b) => b.type === "table");
    expect(table).toEqual({
      type: "table",
      head: ["Tipo de lente", "Función principal"],
      rows: [
        ["Teñido", "Reduce la cantidad de luz visible."],
        ["Polarizado", "Ayuda a reducir reflejos del agua o el pavimento."],
        ["Antirreflejo", "Reduce reflejos sobre la superficie del lente."],
        ["Espejado", "Refleja parte de la luz que llega al lente."],
      ],
    });
  });

  test("elimina scripts, estilos, iframes, atributos y enlaces no https", () => {
    const t = htmlToRichText(`<p onclick="alert(1)">Hola <script>alert("x")</script><style>p{}</style><iframe src="https://x"></iframe><img src=x onerror=alert(1)><a href="javascript:alert(1)">mal</a> <a href="https://allister-eyewear.com/x">bien</a></p>`);
    expect(t).toBe("Hola mal [bien](https://allister-eyewear.com/x)");
    expect(t).not.toMatch(/script|alert|onerror|iframe|javascript/);
  });

  test("entidades, negritas, viñetas y subtítulo en negrita", () => {
    const t = htmlToRichText("<p><strong>¿Por qué elegirlos?</strong></p><ul><li><b>Imán:</b> se abren&nbsp;en un segundo</li></ul><p>Garant&iacute;a &amp; estuche &#8212; incluidos</p>");
    expect(t).toBe("## ¿Por qué elegirlos?\n\n• **Imán:** se abren en un segundo\n\nGarantía & estuche — incluidos");
  });

  test("omite la sección Despacho entera", () => {
    const t = htmlToRichText("<h3>Incluye</h3><p>Estuche.</p><h3>Despacho</h3><p>Despacho gratis.</p><h3>Guía</h3><p>Texto.</p>", { dropSections: DROP_SECTIONS });
    expect(t).toBe("## Incluye\n\nEstuche.\n\n## Guía\n\nTexto.");
  });

  test("las barras dentro de celdas no rompen la tabla", () => {
    const t = htmlToRichText("<table><tr><th>A</th><th>B</th></tr><tr><td>x | y</td><td>z</td></tr></table>");
    expect(parseRichText(t)).toEqual([{ type: "table", head: ["A", "B"], rows: [["x / y", "z"]] }]);
  });
});

test.describe("parseRichText / render", () => {
  test("formato antiguo: viñetas sueltas, subtítulo implícito y separador", () => {
    const blocks = parseRichText("Características\n\n• Uno\n\n• Dos\n\n__________\n\nFin.");
    expect(blocks).toEqual([{ type: "heading", text: "Características" }, { type: "list", items: ["Uno", "Dos"] }, { type: "rule" }, { type: "paragraph", text: "Fin." }]);
  });

  test("tabla sin encabezado y filas desparejas se completan", () => {
    expect(parseRichText("| a | b |\n| c |")).toEqual([{ type: "table", head: null, rows: [["a", "b"], ["c", ""]] }]);
  });

  test("enlaces: solo https", () => {
    expect(parseInline("[ok](https://a.cl) [no](javascript:alert(1))")).toEqual([
      { t: "link", v: "ok", href: "https://a.cl" },
      { t: "text", v: " " },
      { t: "text", v: "[no](javascript:alert(1)" },
      { t: "text", v: ")" },
    ]);
  });

  test("RichText renderiza <table> y escapa HTML del texto", () => {
    const html = renderToStaticMarkup(createElement(RichText, { text: `${htmlToRichText(TABLE_HTML)}\n\n<script>alert(1)</script> **ojo**` }));
    expect(html).toContain("<table>");
    expect(html).toContain('<th scope="col">Tipo de lente</th>');
    expect(html).toContain('<th scope="row">Teñido</th><td data-label="Función principal">Reduce la cantidad de luz visible.</td>');
    expect(html).toContain("&lt;script&gt;");
    expect(html).not.toContain("<script>");
    expect(html).toContain("<strong>ojo</strong>");
  });

  test("texto plano para SEO sin marcas de tabla", () => {
    const t = htmlToRichText(TABLE_HTML);
    expect(plainText(t)).not.toMatch(/\||---|\*\*/);
    expect(plainText(t)).toContain("Teñido Reduce la cantidad de luz visible.");
    expect(richTextToPlain(t)).toContain("Teñido: Reduce la cantidad de luz visible.");
  });
});

/* ------------------------------------------------------------------ detección de cambios */

const sp = (over: Partial<ShopifyProduct> = {}): ShopifyProduct => ({
  id: 101,
  title: "Anteojos de sol polarizados Oliver II Demi Green con protección UV y antirreflejo",
  handle: "oliver-ii",
  body_html: "<p>Nueva descripción.</p>",
  updated_at: "2026-12-02T18:19:11-03:00",
  product_type: "Anteojos de sol",
  tags: [],
  variants: [{ id: 1, title: "Default Title", sku: "L176", price: "98000", compare_at_price: "120000", available: true }],
  images: [{ id: 11, src: "https://cdn.shopify.com/s/files/IMG_8571.jpg?v=1" }],
  options: [{ name: "Title" }],
  ...over,
});
const row = (over: Partial<ProductLike> = {}): ProductLike => ({
  id: "p1",
  sku: "L176",
  slug: "oliver-ii",
  name: "Oliver II Demi Green",
  description: "Descripción antigua.",
  price_clp: 98000,
  compare_price_clp: 120000,
  stock: 10,
  variants: [],
  tags: ["luxe"],
  image_url: "https://x.supabase.co/storage/v1/object/public/productos/L176/s-IMG_8571-hd.webp",
  gallery_images: [],
  active: true,
  updated_at: "2026-12-02T16:49:05Z",
  shopify_sync: null,
  ...over,
});
const resolver: ImageResolver = (img) => ({ id: img.id, src: img.src.split("?")[0], url: img.src.includes("IMG_8571") ? "https://x.supabase.co/storage/v1/object/public/productos/L176/s-IMG_8571-hd.webp" : null, path: "L176/abc/s-new-hd.webp" });

test.describe("decide (fusión a 3 vías)", () => {
  const snap = { v: 1, src: { description: "A" }, db: { description: "X" } };
  test("Shopify igual → sin cambios", () => expect(decide({ field: "description", src: "A", ours: "Y", desired: "Z", snap, legacyEdited: false })).toBe("unchanged"));
  test("Shopify cambió, lo nuestro no → aplicar", () => expect(decide({ field: "description", src: "B", ours: "X", desired: "Z", snap, legacyEdited: true })).toBe("apply"));
  test("cambiaron ambos → conflicto", () => expect(decide({ field: "description", src: "B", ours: "Y", desired: "Z", snap, legacyEdited: false })).toBe("conflict"));
  test("ya coincide → same", () => expect(decide({ field: "description", src: "B", ours: "Z", desired: "Z", snap, legacyEdited: true })).toBe("same"));
  test("sin instantánea: decide la fecha de edición", () => {
    expect(decide({ field: "description", src: "B", ours: "Y", desired: "Z", snap: null, legacyEdited: false })).toBe("apply");
    expect(decide({ field: "description", src: "B", ours: "Y", desired: "Z", snap: null, legacyEdited: true })).toBe("conflict");
  });
});

test.describe("planProduct", () => {
  test("primera sincronización sin ediciones: aplica descripción y etiquetas; foto ya alojada no se sube", () => {
    const plan = planProduct(sp(), row(), ["luxe", "luxe-polarizados-antirreflejo"], resolver);
    expect(plan.patch.description).toBe("Nueva descripción.");
    expect(plan.patch.tags).toEqual(["luxe", "luxe-polarizados-antirreflejo"]);
    expect(plan.patch.price_clp).toBeUndefined();
    expect(plan.images).toBeNull();
    expect(plan.conflicts).toEqual([]);
    expect(plan.snapshot.db.description).toBe(hashValue("Nueva descripción."));
  });

  test("el admin editó después de la última sincronización: se conserva lo nuestro y hay conflicto", () => {
    const first = planProduct(sp({ body_html: "<p>v1</p>" }), row({ description: "v1" }), ["luxe"], resolver);
    const edited = row({ description: "Texto del admin", shopify_sync: first.snapshot, updated_at: "2026-12-03T10:00:00Z" });
    const plan = planProduct(sp({ body_html: "<p>v2</p>" }), edited, ["luxe"], resolver);
    expect(plan.patch.description).toBeUndefined();
    expect(plan.conflicts.map((c) => [c.field, c.reason])).toEqual([["description", "editado-en-panel"]]);
    // y si Shopify no cambia, no se reporta nada
    expect(planProduct(sp({ body_html: "<p>v1</p>" }), edited, ["luxe"], resolver).conflicts).toEqual([]);
  });

  test("guardar el formulario sin cambios (CRLF, espacios) no cuenta como edición", () => {
    const first = planProduct(sp({ body_html: "<p>a</p><p>b</p>" }), row({ description: "x" }), ["luxe"], resolver);
    const saved = row({ description: "a\r\n\r\nb  ", shopify_sync: first.snapshot, updated_at: "2026-12-03T10:00:00Z" });
    const plan = planProduct(sp({ body_html: "<p>c</p>" }), saved, ["luxe"], resolver);
    expect(plan.patch.description).toBe("c");
    expect(plan.conflicts).toEqual([]);
  });

  test("agotado → stock 0; sin instantánea no se repone stock que el admin bajó", () => {
    const soldOut = sp({ variants: [{ id: 1, title: "Default Title", sku: "L176", price: "98000", compare_at_price: "120000", available: false }] });
    expect(planProduct(soldOut, row(), ["luxe"], resolver).patch.stock).toBe(0);
    expect(planProduct(sp(), row({ stock: 0 }), ["luxe"], resolver).patch.stock).toBeUndefined();
  });

  test("precio: cambio normal se aplica; salto >40% se reporta sin aplicar", () => {
    const p1 = planProduct(sp({ variants: [{ id: 1, title: "Default Title", sku: "L176", price: "89900", compare_at_price: "120000", available: true }] }), row(), ["luxe"], resolver);
    expect(p1.patch.price_clp).toBe(89900);
    const p2 = planProduct(sp({ variants: [{ id: 1, title: "Default Title", sku: "L176", price: "19900", compare_at_price: null, available: true }] }), row(), ["luxe"], resolver);
    expect(p2.patch.price_clp).toBeUndefined();
    expect(p2.conflicts[0]?.reason).toBe("cambio-de-precio-grande");
  });

  test("foto nueva en Shopify → se planifica subirla", () => {
    const plan = planProduct(sp({ images: [{ id: 11, src: "https://cdn.shopify.com/s/files/IMG_8571.jpg?v=1" }, { id: 12, src: "https://cdn.shopify.com/s/files/NUEVA.jpg?v=1" }] }), row(), ["luxe"], resolver);
    expect(plan.images?.map((i) => i.url === null)).toEqual([false, true]);
  });

  test("título distinto en Shopify: aviso, no se pisa el nombre corto", () => {
    const first = planProduct(sp(), row(), ["luxe"], resolver);
    const plan = planProduct(sp({ title: "Otro título" }), row({ shopify_sync: first.snapshot }), ["luxe"], resolver);
    expect(plan.notices.map((n) => n.reason)).toEqual(["titulo-distinto"]);
    expect(plan.patch).toEqual({});
  });

  test("hashes de fuente estables ante ?v= de la CDN", () => {
    const a = sourceHashes(sp(), ["luxe"]);
    const b = sourceHashes(sp({ images: [{ id: 11, src: "https://cdn.shopify.com/s/files/IMG_8571.jpg?v=999" }] }), ["luxe"]);
    expect(a.images).toBe(b.images);
    expect(ourHashes(row()).images).toBe(hashValue([row().image_url]));
  });
});

test.describe("planRemoval / planCollection", () => {
  test("producto que desaparece de Shopify se oculta; si el admin lo editó después, conflicto", () => {
    expect(planRemoval(row()).hide).toBe(true);
    const r = planRemoval(row({ updated_at: new Date(Date.parse(LEGACY_BASELINE_AT) + 60_000).toISOString() }));
    expect(r.hide).toBe(false);
    expect(r.conflict?.field).toBe("active");
  });

  test("colección: membresía y orden de Shopify", () => {
    const sc: ShopifyCollection = { id: 9, title: "LUXE", handle: "luxe", description: "<p>Intro</p>", updated_at: "2026-12-02T00:00:00Z" };
    const c = { id: "c1", slug: "luxe", name: "LUXE", intro: "Intro.", updated_at: "2026-12-02T15:03:00Z", shopify_sync: null };
    const plan = planCollection(sc, c, [{ product_id: "a", position: 0 }], ["b", "a"], [2, 1]);
    expect(plan.membership).toBe(true);
    expect(plan.introPatch).toBeUndefined();
    const again = planCollection(sc, { ...c, shopify_sync: { ...plan.snapshot, db: { ...plan.snapshot.db, membership: hashValue(["a:1", "b:0"]) } } }, [{ product_id: "b", position: 0 }, { product_id: "a", position: 1 }], ["b", "a"], [2, 1]);
    expect(again.membership).toBe(false);
    expect(again.conflicts).toEqual([]);
  });
});

test("nombres cortos desde el título SEO y claves de foto", () => {
  expect(shortName("Anteojos de sol polarizados Oliver II Demi Green con protección UV y antirreflejo")).toBe("Oliver II Demi Green");
  expect(shortName("Anteojos de lectura magnéticos Jimmy Brown")).toBe("Jimmy Brown");
  expect(imageKey("https://x/productos/L176/s-IMG_8571-hd.webp")).toBe(imageKey("https://cdn.shopify.com/s/files/IMG_8571.jpg?v=3"));
  expect(imageKey("https://x/productos/L176/a1b2c3/s-IMG_8571-hd.webp")).toBe("img8571");
});
