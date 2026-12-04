// Aplica el preset de opciones "Aumento" a los productos que en la tienda Shopify original
// lo tenían: los de la colección Filtro Azul (la app de opciones de Shopify se asignaba por
// colección; no son variantes, por eso products.json solo trae "Default Title").
// Empareja por shopify_id, handle (= slug) o SKU. Idempotente: no pisa productos que ya
// tienen opciones propias. Uso: node scripts/backfill-options.mjs [--dry]
import { readFileSync } from "node:fs";
import { dbClient } from "./db-migrate.mjs";

const DRY = process.argv.includes("--dry");
const PRESET = "aumento-lectura";
const source = JSON.parse(readFileSync("supabase/data/shopify/collection-filtro-azul.json", "utf8")).products;

const ids = source.map((p) => String(p.id));
const handles = source.map((p) => p.handle);
const skus = [...new Set(source.flatMap((p) => (Array.isArray(p.variants) ? p.variants : []).map((v) => v.sku).filter(Boolean)).map((s) => String(s).toUpperCase()))];

const client = dbClient();
await client.connect();
try {
  const { rows: [preset] } = await client.query("select id, options from public.option_presets where slug = $1", [PRESET]);
  if (!preset) throw new Error(`Falta el preset ${PRESET} (corre npm run db:migrate).`);
  const { rows: matched } = await client.query(
    `select id, sku, slug, shopify_id::text, jsonb_array_length(options) > 0 as has_options, option_preset_id
       from public.products where shopify_id::text = any($1) or slug = any($2) or sku = any($3)`,
    [ids, handles, skus],
  );
  const found = new Set(matched.flatMap((m) => [m.shopify_id, m.slug, m.sku]));
  const unmatched = source.filter((p) => !found.has(String(p.id)) && !found.has(p.handle));
  const pending = matched.filter((m) => !m.has_options);
  const alreadyOwn = matched.filter((m) => m.has_options && m.option_preset_id !== preset.id);
  let updated = 0;
  if (!DRY && pending.length) {
    const r = await client.query(
      "update public.products set options = $1::jsonb, option_preset_id = $2 where id = any($3) and jsonb_array_length(options) = 0",
      [JSON.stringify(preset.options), preset.id, pending.map((m) => m.id)],
    );
    updated = r.rowCount ?? 0;
  }
  console.log(JSON.stringify({
    modo: DRY ? "dry-run" : "aplicado",
    shopify_filtro_azul: source.length,
    emparejados: matched.length,
    actualizados: updated,
    ya_tenian_el_preset: matched.length - pending.length - alreadyOwn.length,
    con_opciones_propias_sin_tocar: alreadyOwn.map((m) => m.sku),
    sin_pareja_en_la_base: unmatched.map((p) => ({ handle: p.handle, id: p.id })),
  }, null, 2));
} finally {
  await client.end();
}
