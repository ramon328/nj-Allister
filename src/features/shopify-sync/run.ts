import "server-only";
import { revalidatePath } from "next/cache";
import { createAdminClient } from "@/lib/supabase/admin";
import type { CollectionRow, Json, ProductRow } from "@/lib/supabase/database.types";
import { FetchBudgetError, ShopifyFetcher } from "./fetcher";
import { enhanceToWebp, publicUrl, rehostImage } from "./images";
import {
  collectionCardText,
  collectionText,
  guessKind,
  hashValue,
  imageKey,
  membershipHash,
  parseSnapshot,
  planCollection,
  planProduct,
  planRemoval,
  safeFileName,
  shopifyProductValues,
  shortName,
  skuFrom,
  slugFromHandle,
  SNAPSHOT_VERSION,
  sourceHashes,
  type ImageResolution,
  type ImageResolver,
  type ProductPlan,
} from "./shared";
import type { JsonValue, ShopifyCollection, ShopifyProduct, SyncChange, SyncConflict, SyncProgress, SyncReport, SyncSnapshot, SyncStats } from "./types";

const ETAG_KEY = "shopify:etags";
const STALE_MIN = 15;
/** Si desaparece más que esto de golpe, no se oculta nada (probable error de Shopify): se avisa. */
const MAX_HIDE_RATIO = 0.15;
const FEATURES: Record<ProductRow["kind"], string[]> = { sol: ["Polarizado", "UV 400"], optico: ["Filtro azul"], lectura: ["UV 400", "Cierre magnético", "Lentes orgánicos"] };

const P_COLS = "id, sku, slug, name, model_code, color_label, kind, description, price_clp, compare_price_clp, stock, variants, tags, image_url, gallery_images, active, updated_at, shopify_id, shopify_updated_at, shopify_sync";
type PRow = Pick<ProductRow, "id" | "sku" | "slug" | "name" | "model_code" | "color_label" | "kind" | "description" | "price_clp" | "compare_price_clp" | "stock" | "variants" | "tags" | "image_url" | "gallery_images" | "active" | "updated_at" | "shopify_id"> & {
  shopify_updated_at: string | null;
  shopify_sync: Json | null;
};
type CRow = Pick<CollectionRow, "id" | "slug" | "name" | "intro" | "sort" | "updated_at"> & { shopify_id: number | null; shopify_sync: Json | null };

export type RunOptions = {
  trigger: "manual" | "cron";
  userId?: string | null;
  dryRun?: boolean;
  /** Cron: si ninguna página de Shopify cambió desde la última sincronización completa, termina sin descargar. */
  useEtags?: boolean;
  /** Epoch ms: después de esto no se empiezan escrituras nuevas (lo pendiente queda para la próxima). */
  deadline: number;
  onProgress?: (e: SyncProgress) => void;
};

const emptyStats = (): SyncStats => ({ productos_shopify: 0, colecciones_shopify: 0, creados: 0, actualizados: 0, sin_cambios: 0, ocultados: 0, conflictos: 0, colecciones_creadas: 0, colecciones_actualizadas: 0, fotos_subidas: 0, pendientes: 0, peticiones: 0 });
const asJson = (v: unknown) => v as Json;

export async function runShopifySync(o: RunOptions): Promise<SyncReport> {
  const sb = createAdminClient();
  const emit = (e: SyncProgress) => o.onProgress?.(e);
  const stats = emptyStats();
  const changes: SyncChange[] = [];
  const conflicts: SyncConflict[] = [];
  const backup: { tabla: string; fila: JsonValue }[] = [];
  const dryRun = Boolean(o.dryRun);
  const report = (status: SyncReport["status"], message: string, runId: string | null): SyncReport => ({ runId, status, dryRun, message, stats, changes, conflicts });

  // Candado: una sola ejecución a la vez (índice único parcial). Las colgadas (>15 min) se cierran.
  await sb.from("sync_runs").update({ status: "error", finished_at: new Date().toISOString(), message: "Interrumpida (superó el tiempo máximo)." }).eq("source", "shopify").eq("status", "running").lt("started_at", new Date(Date.now() - STALE_MIN * 60_000).toISOString());
  const { data: run, error: lockErr } = await sb.from("sync_runs").insert({ trigger: o.trigger, dry_run: dryRun, created_by: o.userId ?? null, status: "running" }).select("id").single();
  if (lockErr || !run) {
    const busy = lockErr?.code === "23505";
    return report("skipped", busy ? "Ya hay una sincronización en curso. Espera a que termine." : `No se pudo iniciar: ${lockErr?.message ?? "error desconocido"}`, null);
  }
  const runId = run.id;
  const finish = async (r: SyncReport) => {
    stats.conflictos = conflicts.filter((c) => c.reason === "editado-en-panel" || c.reason === "cambio-de-precio-grande").length;
    await sb.from("sync_runs").update({ status: r.status, finished_at: new Date().toISOString(), stats: asJson(stats), changes: asJson(changes), conflicts: asJson(conflicts), backup: asJson(backup), message: r.message.slice(0, 2000) }).eq("id", runId);
    emit({ type: "done", report: r });
    return r;
  };

  const fetcher = new ShopifyFetcher(o.deadline);
  try {
    /* ---------------- 1. Shopify ---------------- */
    const { data: state } = await sb.from("sync_state").select("value").eq("key", ETAG_KEY).maybeSingle();
    const saved = (state?.value ?? {}) as { etags?: Record<string, string>; complete?: boolean };
    if (o.useEtags && saved.complete && saved.etags && Object.keys(saved.etags).length) {
      emit({ type: "phase", message: "Revisando si hubo cambios en Shopify…" });
      if (!(await fetcher.anyChanged(saved.etags))) {
        stats.peticiones = fetcher.requests;
        return await finish(report("ok", "Shopify no tiene cambios desde la última sincronización.", runId));
      }
    }
    emit({ type: "phase", message: "Leyendo colecciones de Shopify…" });
    const cols = await fetcher.collections();
    emit({ type: "phase", message: "Leyendo productos de Shopify…" });
    const prods = await fetcher.products();
    const etags: Record<string, string> = { ...cols.etags, ...prods.etags };
    const shopCollections = cols.items;
    const shopProducts = prods.items;
    if (shopProducts.length === 0) throw new Error("Shopify devolvió 0 productos: no se toca nada.");
    const orderByHandle = new Map<string, number[]>();
    for (const [i, sc] of shopCollections.entries()) {
      emit({ type: "progress", done: i, total: shopCollections.length, message: `Leyendo la colección “${sc.title}”…` });
      const r = await fetcher.collectionProducts(sc.handle);
      orderByHandle.set(sc.handle, r.items.map((p) => p.id));
      Object.assign(etags, r.etags);
    }
    stats.productos_shopify = shopProducts.length;
    stats.colecciones_shopify = shopCollections.length;
    const handlesBySid = new Map<string, string[]>();
    for (const [h, ids] of orderByHandle) for (const id of ids) handlesBySid.set(String(id), [...(handlesBySid.get(String(id)) ?? []), h]);

    /* ---------------- 2. Base ---------------- */
    emit({ type: "phase", message: "Comparando con la tienda…" });
    const [{ data: pData, error: pErr }, { data: cData, error: cErr }, { data: pcData, error: pcErr }, { data: preset }] = await Promise.all([
      sb.from("products").select(P_COLS).range(0, 9999),
      sb.from("collections").select("id, slug, name, intro, sort, updated_at, shopify_id, shopify_sync").range(0, 999),
      sb.from("product_collections").select("product_id, collection_id, position").range(0, 49999),
      sb.from("option_presets").select("id, options").eq("slug", "aumento-lectura").maybeSingle(),
    ]);
    if (pErr || cErr || pcErr) throw new Error(`No se pudo leer la base: ${(pErr ?? cErr ?? pcErr)?.message}`);
    const rows = (pData ?? []) as unknown as PRow[];
    const dbCols = (cData ?? []) as unknown as CRow[];
    const pcs = pcData ?? [];
    const bySid = new Map(rows.filter((r) => r.shopify_id != null).map((r) => [String(r.shopify_id), r]));
    const bySlug = new Map(rows.map((r) => [r.slug, r]));
    const bySku = new Map(rows.map((r) => [r.sku, r]));

    // Fotos: claves ya alojadas (todas las fichas) y cuántos productos de Shopify comparten cada foto.
    const globalByKey = new Map<string, string>();
    for (const r of rows) for (const u of [r.image_url, ...r.gallery_images]) if (u && (!globalByKey.has(imageKey(u)) || /-hd\.webp$/.test(u))) globalByKey.set(imageKey(u), u);
    const shareCount = new Map<string, number>();
    for (const sp of shopProducts) for (const k of new Set(sp.images.map((i) => imageKey(i.src)))) shareCount.set(k, (shareCount.get(k) ?? 0) + 1);
    const resolverFor = (row: PRow | null): ImageResolver => (img, sku) => {
      const base = img.src.split("?")[0];
      const prev = parseSnapshot(row?.shopify_sync)?.images?.find((x) => x.id === img.id);
      if (prev && prev.src === base) return { id: img.id, src: base, url: prev.url, path: "" };
      const k = imageKey(base);
      if (!prev) {
        const own = row ? [row.image_url, ...row.gallery_images].find((u): u is string => Boolean(u) && imageKey(u as string) === k) : undefined;
        const found = own ?? globalByKey.get(k);
        if (found) return { id: img.id, src: base, url: found, path: "" };
      }
      const h = hashValue(base).slice(0, 6);
      const name = safeFileName(base);
      const path = (shareCount.get(k) ?? 0) > 1 ? `compartidas/${h}/${name}-hd.webp` : `${sku}/${h}/s-${name}-hd.webp`;
      return { id: img.id, src: base, url: null, path };
    };

    /* ---------------- 3. Plan ---------------- */
    type Item = { sp: ShopifyProduct; row: PRow; plan: ProductPlan };
    const items: Item[] = [];
    const fresh: ShopifyProduct[] = [];
    const seen = new Set<string>();
    for (const sp of shopProducts) {
      const sid = String(sp.id);
      const handles = handlesBySid.get(sid) ?? [];
      let row = bySid.get(sid);
      if (!row) {
        const cand = bySlug.get(sp.handle) ?? sp.variants.map((v) => (v.sku ? bySku.get(v.sku.toUpperCase()) : undefined)).find(Boolean);
        if (cand && cand.shopify_id == null) row = cand;
      }
      if (!row) {
        fresh.push(sp);
        continue;
      }
      seen.add(row.id);
      const snap = parseSnapshot(row.shopify_sync);
      const sameStamp = row.shopify_updated_at && Date.parse(row.shopify_updated_at) === Date.parse(sp.updated_at);
      if (snap?.v === SNAPSHOT_VERSION && sameStamp && snap.src.tags === sourceHashes(sp, handles).tags) {
        stats.sin_cambios++;
        continue;
      }
      items.push({ sp, row, plan: planProduct(sp, row, handles, resolverFor(row)) });
    }
    const gone = rows.filter((r) => r.shopify_id != null && !seen.has(r.id) && !shopProducts.some((sp) => String(sp.id) === String(r.shopify_id)));
    const linked = rows.filter((r) => r.shopify_id != null).length;
    const removals = gone.map((r) => ({ row: r, ...planRemoval(r) })).filter((x) => x.hide || x.conflict);
    const tooMany = removals.filter((x) => x.hide).length > Math.max(10, linked * MAX_HIDE_RATIO);

    for (const it of items) conflicts.push(...it.plan.conflicts, ...it.plan.notices);
    for (const x of removals) if (x.conflict) conflicts.push(x.conflict);

    if (dryRun) {
      for (const it of items) {
        if (Object.keys(it.plan.fields).length) {
          stats.actualizados++;
          changes.push({ entity: "product", action: "update", id: it.row.id, label: `${it.row.name} (${it.row.sku})`, slug: it.row.slug, fields: it.plan.fields });
        } else stats.sin_cambios++;
        stats.fotos_subidas += it.plan.images?.filter((i) => !i.url).length ?? 0;
      }
      for (const sp of fresh) {
        stats.creados++;
        changes.push({ entity: "product", action: "create", id: null, label: `${shortName(sp.title)} (${skuFrom(sp)})`, slug: sp.handle, note: `${sp.images.length} fotos por subir` });
      }
      for (const x of removals) if (x.hide && !tooMany) { stats.ocultados++; changes.push({ entity: "product", action: "hide", id: x.row.id, label: `${x.row.name} (${x.row.sku})`, slug: x.row.slug }); }
      for (const sc of shopCollections) {
        const c = dbCols.find((d) => (d.shopify_id != null && String(d.shopify_id) === String(sc.id)) || d.slug === sc.handle);
        const order = orderByHandle.get(sc.handle) ?? [];
        if (!c) {
          stats.colecciones_creadas++;
          changes.push({ entity: "collection", action: "create", id: null, label: sc.title, slug: sc.handle, note: `${order.length} productos` });
          continue;
        }
        const desired = [...new Set(order.map((sid) => bySid.get(String(sid))?.id).filter((x): x is string => Boolean(x)))];
        const linkedNow = new Set([...bySid.values()].map((r) => r.id));
        const plan = planCollection(sc, c, pcs.filter((r) => r.collection_id === c.id && linkedNow.has(r.product_id)), desired, order);
        conflicts.push(...plan.conflicts);
        if (plan.introPatch !== undefined || plan.membership) {
          stats.colecciones_actualizadas++;
          changes.push({ entity: "collection", action: plan.membership ? "membership" : "update", id: c.id, label: c.name, slug: c.slug, note: [plan.introPatch !== undefined ? "introducción" : "", plan.membership ? `pertenencia/orden (${desired.length} productos)` : ""].filter(Boolean).join(" y ") });
        }
      }
      stats.peticiones = fetcher.requests;
      return await finish(report("ok", `Simulación: ${summary(stats)}. No se escribió nada.`, runId));
    }

    /* ---------------- 4. Productos existentes ---------------- */
    const now = new Date().toISOString();
    const touched = new Set<string>();
    const stop = () => Date.now() > o.deadline - 15_000;
    let done = 0;
    const total = items.length + fresh.length;
    for (const it of items) {
      if (stop()) { stats.pendientes++; continue; }
      emit({ type: "progress", done: done++, total, message: `Actualizando ${it.row.name}…` });
      const { plan, row, sp } = it;
      const snap: SyncSnapshot = plan.snapshot;
      const patch: Partial<ProductRow> = { ...plan.patch };
      if (plan.images) {
        const urls: string[] = [];
        for (const img of plan.images) {
          if (img.url) urls.push(img.url);
          else {
            urls.push(await rehostImage(sb, img.src, img.path));
            stats.fotos_subidas++;
          }
        }
        const resolved: ImageResolution[] = plan.images.map((img, i) => ({ ...img, url: urls[i] }));
        patch.image_url = urls[0] ?? null;
        patch.gallery_images = urls.slice(1, 40);
        snap.db.images = hashValue(urls);
        snap.images = resolved.map((r) => ({ id: r.id, src: r.src, url: r.url as string }));
        const before = [row.image_url, ...row.gallery_images].filter(Boolean);
        if (JSON.stringify(before) === JSON.stringify(urls)) delete plan.fields.images;
        else plan.fields.images = { antes: before, despues: urls };
      }
      backup.push({ tabla: "products", fila: row as unknown as JsonValue });
      const { error } = await sb.from("products").update({ ...patch, shopify_id: sp.id, shopify_sync: asJson(snap), shopify_updated_at: sp.updated_at, shopify_synced_at: now }).eq("id", row.id);
      if (error) {
        conflicts.push({ entity: "product", id: row.id, label: `${row.name} (${row.sku})`, field: "description", reason: "error", ours: null, theirs: `Error al guardar: ${error.message}` });
        continue;
      }
      if (Object.keys(plan.fields).length) {
        stats.actualizados++;
        touched.add(row.slug);
        changes.push({ entity: "product", action: "update", id: row.id, label: `${row.name} (${row.sku})`, slug: row.slug, fields: plan.fields });
      } else stats.sin_cambios++;
      bySid.set(String(sp.id), { ...row, shopify_id: sp.id });
    }

    /* ---------------- 5. Productos nuevos ---------------- */
    const models = rows.filter((r) => r.model_code && r.color_label && r.name.endsWith(r.color_label)).map((r) => ({ code: r.model_code as string, name: r.name.slice(0, -(r.color_label as string).length).trim() })).filter((m) => m.name.length >= 2).sort((a, b) => b.name.length - a.name.length);
    for (const sp of fresh) {
      if (stop()) { stats.pendientes++; continue; }
      emit({ type: "progress", done: done++, total, message: `Creando ${shortName(sp.title)}…` });
      const handles = handlesBySid.get(String(sp.id)) ?? [];
      const v = shopifyProductValues(sp, handles);
      const kind = guessKind(sp, handles);
      const name = shortName(sp.title);
      const model = models.find((m) => name.toLowerCase().startsWith(`${m.name.toLowerCase()} `));
      let sku = skuFrom(sp) || `SHOP-${sp.id}`;
      for (let n = 2; bySku.has(sku); n++) sku = `${skuFrom(sp).slice(0, 36)}-${n}`;
      let slug = slugFromHandle(sp.handle) || `producto-${sp.id}`;
      for (let n = 2; bySlug.has(slug); n++) slug = `${slugFromHandle(sp.handle, 90)}-${n}`;
      const resolver = resolverFor(null);
      const imgs = sp.images.slice(0, 40).map((i) => resolver(i, sku));
      const urls: string[] = [];
      for (const img of imgs) {
        if (img.url) urls.push(img.url);
        else {
          urls.push(await rehostImage(sb, img.src, img.path));
          stats.fotos_subidas++;
        }
      }
      const blue = handles.includes("filtro-azul") && preset;
      const src = sourceHashes(sp, handles);
      const insert: Partial<ProductRow> = {
        sku, slug, name, kind,
        model_code: model?.code ?? null,
        color_label: model ? name.slice(model.name.length).trim() || null : null,
        description: v.description,
        features: FEATURES[kind],
        price_clp: v.price.price,
        compare_price_clp: v.price.compare,
        image_url: urls[0] ?? null,
        gallery_images: urls.slice(1),
        variants: v.variants,
        stock: v.available ? 10 : 0,
        active: v.available,
        featured: false,
        tags: v.tags,
        shopify_id: sp.id,
        ...(blue ? { options: preset.options, option_preset_id: preset.id } : {}),
      };
      const snap: SyncSnapshot = {
        v: SNAPSHOT_VERSION,
        src: { ...src },
        db: {
          description: hashValue(v.description ?? ""), // = normDescription(null) en ourHashes
          price: hashValue(v.price),
          stock: hashValue(v.available),
          variants: hashValue(v.variants),
          tags: hashValue(v.tags),
          images: hashValue(urls),
          active: hashValue(v.available),
        },
        images: imgs.map((r, i) => ({ id: r.id, src: r.src, url: urls[i] })),
      };
      const { data: ins, error } = await sb.from("products").insert({ ...insert, shopify_sync: asJson(snap), shopify_updated_at: sp.updated_at, shopify_synced_at: now }).select(P_COLS).single();
      if (error || !ins) {
        conflicts.push({ entity: "product", id: String(sp.id), label: `${name} (${sku})`, field: "description", reason: "error", ours: null, theirs: `No se pudo crear: ${error?.message ?? "error"}` });
        continue;
      }
      const newRow = ins as unknown as PRow;
      bySid.set(String(sp.id), newRow);
      bySku.set(sku, newRow);
      bySlug.set(slug, newRow);
      stats.creados++;
      touched.add(slug);
      changes.push({ entity: "product", action: "create", id: newRow.id, label: `${name} (${sku})`, slug, note: `Revisar nombre, modelo y color: vienen del título de Shopify (“${sp.title}”).` });
    }

    /* ---------------- 6. Ya no publicados en Shopify: ocultar ---------------- */
    if (tooMany) {
      conflicts.push({ entity: "product", id: "-", label: `${removals.length} productos`, field: "active", reason: "error", ours: "visibles", theirs: "no aparecen en Shopify: no se ocultaron por seguridad (demasiados de una vez)" });
    } else {
      for (const x of removals) {
        if (!x.hide || stop()) continue;
        backup.push({ tabla: "products", fila: x.row as unknown as JsonValue });
        const { error } = await sb.from("products").update({ active: false, shopify_sync: asJson(x.snapshot), shopify_synced_at: now }).eq("id", x.row.id);
        if (error) continue;
        stats.ocultados++;
        touched.add(x.row.slug);
        changes.push({ entity: "product", action: "hide", id: x.row.id, label: `${x.row.name} (${x.row.sku})`, slug: x.row.slug, note: "Ya no está publicado en Shopify: se ocultó (no se borra)." });
      }
    }

    /* ---------------- 7. Colecciones ---------------- */
    const partial = stats.pendientes > 0;
    let maxSort = Math.max(0, ...dbCols.map((c) => c.sort));
    let colChanged = false;
    const linkedIds = new Set([...bySid.values()].map((r) => r.id));
    if (!partial) {
      for (const sc of shopCollections) {
        const order = orderByHandle.get(sc.handle) ?? [];
        const desired = [...new Set(order.map((sid) => bySid.get(String(sid))?.id).filter((x): x is string => Boolean(x)))];
        const c = dbCols.find((d) => (d.shopify_id != null && String(d.shopify_id) === String(sc.id)) || d.slug === sc.handle);
        if (!c) {
          if (await createCollection(sb, sc, desired, order, ++maxSort, now, changes)) {
            stats.colecciones_creadas++;
            colChanged = true;
          }
          continue;
        }
        const members = pcs.filter((r) => r.collection_id === c.id && linkedIds.has(r.product_id));
        const plan = planCollection(sc, { ...c, intro: c.intro }, members, desired, order);
        conflicts.push(...plan.conflicts);
        const fields: Record<string, { antes: JsonValue; despues: JsonValue }> = {};
        const upd: Partial<CollectionRow> = { shopify_id: sc.id, shopify_sync: asJson(plan.snapshot), shopify_updated_at: sc.updated_at, shopify_synced_at: now };
        if (plan.introPatch !== undefined) {
          upd.intro = plan.introPatch;
          fields.intro = { antes: c.intro, despues: plan.introPatch };
        }
        if (plan.membership) {
          backup.push({ tabla: "product_collections", fila: { collection_id: c.id, filas: members } as unknown as JsonValue });
          const keep = new Set(desired);
          const drop = members.filter((m) => !keep.has(m.product_id)).map((m) => m.product_id);
          if (drop.length) await sb.from("product_collections").delete().eq("collection_id", c.id).in("product_id", drop);
          if (desired.length) await sb.from("product_collections").upsert(desired.map((pid, i) => ({ product_id: pid, collection_id: c.id, position: i })), { onConflict: "product_id,collection_id" });
          const added = desired.filter((id) => !members.some((m) => m.product_id === id)).length;
          fields.productos = { antes: members.length, despues: desired.length };
          if (added || drop.length) fields.cambios = { antes: null, despues: `+${added} / −${drop.length}, orden de Shopify` };
          plan.snapshot.db.membership = membershipHash(desired);
        }
        backup.push({ tabla: "collections", fila: c as unknown as JsonValue });
        await sb.from("collections").update({ ...upd, shopify_sync: asJson(plan.snapshot) }).eq("id", c.id);
        if (Object.keys(fields).length) {
          stats.colecciones_actualizadas++;
          colChanged = true;
          changes.push({ entity: "collection", action: plan.membership ? "membership" : "update", id: c.id, label: c.name, slug: c.slug, fields });
        }
      }
    }

    /* ---------------- 8. Cachés ---------------- */
    if (touched.size || colChanged) {
      try {
        revalidatePath("/");
        revalidatePath("/coleccion");
        revalidatePath("/admin/productos");
        revalidatePath("/admin/colecciones");
        if (touched.size > 40) revalidatePath("/lentes/[slug]", "page");
        else for (const s of touched) revalidatePath(`/lentes/${s}`);
      } catch (e) {
        console.error("[shopify-sync] revalidate", e instanceof Error ? e.message : e);
      }
    }

    await sb.from("sync_state").upsert({ key: ETAG_KEY, value: asJson({ etags, complete: !partial }), updated_at: now });
    stats.peticiones = fetcher.requests;
    return await finish(report(partial ? "partial" : "ok", partial ? `Parcial: ${summary(stats)}. Quedan ${stats.pendientes} productos para la próxima ejecución (o vuelve a sincronizar).` : summary(stats), runId));
  } catch (e) {
    stats.peticiones = fetcher.requests;
    const msg = e instanceof FetchBudgetError ? "Se acabó el tiempo consultando Shopify: se reintentará en la próxima ejecución." : e instanceof Error ? e.message : String(e);
    console.error("[shopify-sync]", msg);
    const r = await finish(report(stats.actualizados || stats.creados ? "partial" : "error", msg, runId));
    emit({ type: "error", message: msg });
    return r;
  }
}

function summary(s: SyncStats): string {
  const parts = [`${s.creados} creados`, `${s.actualizados} actualizados`, `${s.sin_cambios} sin cambios`];
  if (s.ocultados) parts.push(`${s.ocultados} ocultados`);
  if (s.colecciones_creadas) parts.push(`${s.colecciones_creadas} colecciones nuevas`);
  if (s.colecciones_actualizadas) parts.push(`${s.colecciones_actualizadas} colecciones actualizadas`);
  if (s.fotos_subidas) parts.push(`${s.fotos_subidas} fotos subidas`);
  return parts.join(", ");
}

async function createCollection(sb: ReturnType<typeof createAdminClient>, sc: ShopifyCollection, desired: string[], order: number[], sort: number, now: string, changes: SyncChange[]): Promise<boolean> {
  const slug = slugFromHandle(sc.handle, 64);
  if (!/^[a-z0-9][a-z0-9-]{1,63}$/.test(slug)) return false;
  let image: string | null = null;
  if (sc.image?.src) {
    const base = sc.image.src.split("?")[0];
    const path = `colecciones/${slug}-${hashValue(base).slice(0, 6)}.webp`;
    try {
      const head = await fetch(publicUrl(sb, path), { method: "HEAD", cache: "no-store" }).catch(() => null);
      if (!head?.ok) {
        const res = await fetch(base, { cache: "no-store", signal: AbortSignal.timeout(30_000) });
        if (res.ok) await sb.storage.from("productos").upload(path, await enhanceToWebp(Buffer.from(await res.arrayBuffer())), { contentType: "image/webp", cacheControl: "31536000", upsert: false });
      }
      image = publicUrl(sb, path);
    } catch {
      image = null;
    }
  }
  const intro = collectionText(sc.description);
  const snapshot: SyncSnapshot = { v: SNAPSHOT_VERSION, src: { intro: hashValue(sc.description ?? ""), membership: hashValue(order) }, db: { intro: hashValue(intro), membership: membershipHash(desired) } };
  const { data, error } = await sb
    .from("collections")
    .insert({ slug, name: sc.title.trim().slice(0, 80), description: collectionCardText(sc.description), intro, image_url: image, active: true, sort, shopify_id: sc.id, shopify_sync: asJson(snapshot), shopify_updated_at: sc.updated_at, shopify_synced_at: now })
    .select("id")
    .single();
  if (error || !data) return false;
  if (desired.length) await sb.from("product_collections").upsert(desired.map((pid, i) => ({ product_id: pid, collection_id: data.id, position: i })), { onConflict: "product_id,collection_id" });
  changes.push({ entity: "collection", action: "create", id: data.id, label: sc.title, slug, fields: { productos: { antes: 0, despues: desired.length }, intro: { antes: null, despues: intro }, foto: { antes: null, despues: image } } });
  return true;
}
