"use client";
import { useEffect, useMemo, useRef, useState, useTransition, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Badge, Banner } from "@/components/ui";
import { btn, EmptyState } from "@/features/admin/ui/page";
import { Icon } from "@/features/admin/ui/icons";
import { toast } from "@/features/admin/ui/toast";
import { useConfirm } from "@/features/admin/ui/confirm";
import { formatDate } from "@/lib/format";
import type { SocialMetrics } from "@/lib/supabase/database.types";
import { createSocialPost, deleteSocialPost, prepareSocialUpload, reorderSocialPosts, searchSocialProducts, setSocialPostProducts, suggestForPost, syncSocialNow, updateSocialPost } from "../actions";
import type { AdminProductLite, AdminSocialPost, MetaSocialStatus } from "../server";
import { badgeFor, formatCompact, headlineViews, rankFame, SOURCE_LABEL, uploadType, viewsSuffix } from "../shared";
import s from "./admin-social.module.css";

type Tab = "todas" | "tienda" | "nuevas" | "ocultas";
const TABS: Array<{ key: Tab; label: string }> = [
  { key: "todas", label: "Todas" },
  { key: "tienda", label: "En la tienda" },
  { key: "nuevas", label: "Nuevas sin producto" },
  { key: "ocultas", label: "Ocultas" },
];

const EDIT_METRICS: Array<{ key: keyof SocialMetrics; label: string }> = [
  { key: "views", label: "Vistas / reproducciones" },
  { key: "likes", label: "Me gusta" },
  { key: "comments", label: "Comentarios" },
  { key: "shares", label: "Compartidos" },
  { key: "saves", label: "Guardados" },
  { key: "reach", label: "Alcance" },
];

/** Portada de un video elegido en el equipo (para la grilla y la tienda), sin pasar por el servidor. */
async function posterFromVideo(file: File): Promise<Blob | null> {
  const url = URL.createObjectURL(file);
  try {
    const v = document.createElement("video");
    v.muted = true;
    v.playsInline = true;
    v.preload = "auto";
    v.src = url;
    await new Promise<void>((res, rej) => {
      v.onloadeddata = () => res();
      v.onerror = () => rej(new Error("video"));
      setTimeout(() => rej(new Error("timeout")), 15_000);
    });
    v.currentTime = Math.min(1, (v.duration || 2) / 3);
    await new Promise<void>((res) => {
      v.onseeked = () => res();
      setTimeout(res, 4000);
    });
    const w = Math.min(720, v.videoWidth || 720);
    const h = Math.round(w * ((v.videoHeight || 1280) / (v.videoWidth || 720)));
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    c.getContext("2d")?.drawImage(v, 0, 0, w, h);
    return await new Promise<Blob | null>((res) => c.toBlob((b) => res(b), "image/webp", 0.85));
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function put(url: string, body: Blob, type: string): Promise<boolean> {
  try {
    const res = await fetch(url, { method: "PUT", body, headers: { "Content-Type": type || "application/octet-stream", "x-upsert": "false" } });
    return res.ok;
  } catch {
    return false;
  }
}

export function AdminSocial({ posts, meta }: { posts: AdminSocialPost[]; meta: MetaSocialStatus }) {
  const router = useRouter();
  const [tab, setTab] = useState<Tab>("todas");
  const [editing, setEditing] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [syncing, startSync] = useTransition();
  const [moving, startMove] = useTransition();

  const fame = useMemo(() => rankFame(posts.filter((p) => p.visible).map((p) => ({ id: p.id, metrics: p.metrics, productIds: p.products.map((x) => x.id) }))), [posts]);
  const counts: Record<Tab, number> = {
    todas: posts.length,
    tienda: posts.filter((p) => p.visible).length,
    nuevas: posts.filter((p) => !p.products.length).length,
    ocultas: posts.filter((p) => !p.visible).length,
  };
  const list = posts.filter((p) => (tab === "tienda" ? p.visible : tab === "nuevas" ? !p.products.length : tab === "ocultas" ? !p.visible : true));
  const current = posts.find((p) => p.id === editing) ?? null;
  const totals = posts.reduce((a, p) => ({ clicks: a.clicks + p.clicks, cart: a.cart + p.add_to_cart }), { clicks: 0, cart: 0 });
  const topSeller = [...posts].filter((p) => p.add_to_cart > 0).sort((a, b) => b.add_to_cart - a.add_to_cart)[0];

  function sync() {
    startSync(async () => {
      const r = await syncSocialNow();
      toast(r.message, r.ok ? "ok" : "error");
      if (r.ok) router.refresh();
    });
  }

  function move(id: string, dir: -1 | 1) {
    const ids = posts.map((p) => p.id);
    const i = ids.indexOf(id);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    startMove(async () => {
      const r = await reorderSocialPosts(ids);
      if (!r.ok) toast(r.message, "error");
      router.refresh();
    });
  }

  return (
    <div className={s.wrap}>
      <div className={s.toolbar}>
        <div className={s.actions}>
          <span className={s.syncWrap}>
            <button type="button" className={btn.secondary} onClick={sync} disabled={!meta.connected || syncing} aria-describedby={!meta.connected ? "social-sync-why" : undefined} aria-busy={syncing}>
              <Icon name="spark" />{syncing ? "Sincronizando…" : "Sincronizar con Meta"}
            </button>
          </span>
          <button type="button" className={btn.primary} onClick={() => setAdding(true)} data-testid="social-add"><Icon name="plus" />Agregar manual</button>
        </div>
        {!meta.connected ? (
          <p id="social-sync-why" className={s.why}>
            <strong>Modo manual.</strong> {meta.reason} Mientras tanto, sube el video o la foto y pega el enlace del reel. Cuando conectes Meta, las publicaciones y anuncios llegan solos (ocultos, para que elijas el producto) y las métricas se actualizan cada día.
          </p>
        ) : (
          <p className={s.why}>Conectado{meta.igUsername ? ` a @${meta.igUsername}` : ""}{meta.adAccount ? ` · anuncios de ${meta.adAccount}` : ""}. Lo que llega de Meta entra oculto hasta que vincules el producto. Las métricas se actualizan solas cada día.</p>
        )}
      </div>

      {posts.length ? (
        <div className={s.kpis}>
          <Kpi label="En la tienda" value={String(counts.tienda)} />
          <Kpi label="Clics en reels" value={formatCompact(totals.clicks)} />
          <Kpi label="Al carro desde reels" value={formatCompact(totals.cart)} />
          <Kpi label="Reel que más vende" value={topSeller ? (topSeller.products[0]?.name ?? "—") : "—"} small />
        </div>
      ) : null}

      <nav className={s.tabs} aria-label="Filtrar publicaciones">
        {TABS.map((t) => (
          <button key={t.key} type="button" className={`${s.tab} ${tab === t.key ? s.tabOn : ""}`} aria-pressed={tab === t.key} onClick={() => setTab(t.key)}>
            {t.label}<span className={s.count}>{counts[t.key]}</span>
          </button>
        ))}
      </nav>

      {list.length ? (
        <ul className={s.grid} aria-busy={moving}>
          {list.map((p) => {
            const f = fame.get(p.id);
            const views = headlineViews(p.metrics);
            const idx = posts.findIndex((x) => x.id === p.id);
            return (
              <li key={p.id} className={s.card} data-testid="social-card" data-post={p.id}>
                <button type="button" className={s.thumb} onClick={() => setEditing(p.id)} aria-label={`Editar publicación${p.products[0] ? ` de ${p.products[0].name}` : ""}`}>
                  <Thumb post={p} />
                  <span className={s.thumbTags}>
                    {p.visible ? <Badge tone="ok">En la tienda</Badge> : !p.products.length ? <Badge tone="warn">Nueva</Badge> : <Badge>Oculta</Badge>}
                    {f?.global ? <Badge tone="accent">Más visto</Badge> : null}
                  </span>
                  {p.media_type === "video" ? <span className={s.play} aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M8 5.5v13l11-6.5z" /></svg></span> : null}
                </button>
                <div className={s.body}>
                  <p className={s.meta}>
                    <span>{SOURCE_LABEL[p.source]}</span>
                    {p.posted_at ? <span>{formatDate(p.posted_at)}</span> : null}
                    {p.featured ? <span className={s.star}>Destacado</span> : null}
                  </p>
                  <p className={s.metrics}>
                    <span title="Vistas o reproducciones"><strong>{views ? formatCompact(views) : "—"}</strong> vistas</span>
                    <span title="Clics en el reel en la tienda"><strong>{formatCompact(p.clicks)}</strong> clics</span>
                    <span title="Agregados al carro desde el reel"><strong>{formatCompact(p.add_to_cart)}</strong> al carro</span>
                  </p>
                  {p.metrics.ad_spend !== undefined ? <p className={s.ad}>Anuncio 30 días: {p.metrics.ad_purchases ?? 0} compras{p.metrics.roas !== undefined ? ` · ROAS ${p.metrics.roas.toFixed(2)}` : ""}</p> : null}
                  {p.products.length ? (
                    <ul className={s.chips} aria-label="Productos vinculados">
                      {p.products.map((x) => <li key={x.id} className={x.is_primary ? s.chipMain : s.chip}>{x.name}</li>)}
                    </ul>
                  ) : p.suggestions.length ? (
                    <p className={s.suggest}>¿Es {p.suggestions[0].name}? <button type="button" className={s.link} onClick={() => setEditing(p.id)}>Revisar</button></p>
                  ) : (
                    <p className={s.suggest}>Sin producto vinculado.</p>
                  )}
                  <div className={s.cardFoot}>
                    <button type="button" className={btn.plain} onClick={() => setEditing(p.id)}>Editar</button>
                    <span className={s.order}>
                      <button type="button" className={s.iconBtn} onClick={() => move(p.id, -1)} disabled={idx <= 0 || moving} aria-label="Mover antes"><Icon name="arrow-left" /></button>
                      <button type="button" className={s.iconBtn} onClick={() => move(p.id, 1)} disabled={idx >= posts.length - 1 || moving} aria-label="Mover después"><Icon name="arrow-right" /></button>
                    </span>
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      ) : (
        <EmptyState
          title={posts.length ? "Nada en este filtro" : "Aún no hay contenido social"}
          action={posts.length ? undefined : <button type="button" className={btn.primary} onClick={() => setAdding(true)}><Icon name="plus" />Agregar el primer reel</button>}
        >
          {posts.length ? <p>Prueba con otra pestaña.</p> : <p>Sube el video de tu reel más visto, pega su enlace y vincula el lente que aparece. En la ficha del producto se verá “Visto en Instagram” y en la portada la sección de reels.</p>}
        </EmptyState>
      )}

      {adding ? <AddDialog onClose={() => setAdding(false)} onCreated={(id) => { setAdding(false); router.refresh(); setEditing(id); }} /> : null}
      {current ? <EditDialog key={current.id} post={current} autoBadge={badgeFor(current, fame.get(current.id), current.products[0]?.id)} onClose={() => setEditing(null)} /> : null}
    </div>
  );
}

function Kpi({ label, value, small }: { label: string; value: string; small?: boolean }) {
  return (
    <div className={s.kpi}>
      <span className={s.kpiLabel}>{label}</span>
      <strong className={small ? s.kpiSmall : s.kpiValue}>{value}</strong>
    </div>
  );
}

function Thumb({ post }: { post: Pick<AdminSocialPost, "posterUrl" | "imageUrls" | "videoUrl"> }) {
  const src = post.posterUrl ?? post.imageUrls[0];
  // eslint-disable-next-line @next/next/no-img-element -- miniatura del bucket social (webp)
  if (src) return <img src={src} alt="" className={s.thumbImg} loading="lazy" />;
  if (post.videoUrl) return <video src={`${post.videoUrl}#t=0.5`} className={s.thumbImg} muted playsInline preload="metadata" aria-hidden="true" />;
  return <span className={s.thumbEmpty}>Sin media</span>;
}

/* ------------------------------ diálogo base ------------------------------ */

function Sheet({ title, onClose, children, footer, testId }: { title: string; onClose: () => void; children: ReactNode; footer: ReactNode; testId: string }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
  }, []);
  return (
    <dialog ref={ref} className={s.sheet} aria-labelledby={`${testId}-title`} onCancel={(e) => { e.preventDefault(); onClose(); }} data-testid={testId}>
      <header className={s.sheetHead}>
        <h2 id={`${testId}-title`} className={s.sheetTitle}>{title}</h2>
        <button type="button" className={s.iconBtn} onClick={onClose} aria-label="Cerrar"><Icon name="close" /></button>
      </header>
      <div className={s.sheetBody}>{children}</div>
      <footer className={s.sheetFoot}>{footer}</footer>
    </dialog>
  );
}

/* ------------------------------ agregar manual ------------------------------ */

function AddDialog({ onClose, onCreated }: { onClose: () => void; onCreated: (id: string) => void }) {
  const [files, setFiles] = useState<File[]>([]);
  const [permalink, setPermalink] = useState("");
  const [caption, setCaption] = useState("");
  const [date, setDate] = useState("");
  const [views, setViews] = useState("");
  const [likes, setLikes] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const preview = useMemo(() => (files[0] ? URL.createObjectURL(files[0]) : null), [files]);
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);
  const isVideo = files[0] ? uploadType(files[0].name, files[0].type)?.kind === "video" : false;

  async function submit() {
    setError(null);
    if (!files.length) return setError("Elige el video o las fotos del post.");
    setBusy("Preparando…");
    const prep = await prepareSocialUpload(files.map((f) => ({ name: f.name, size: f.size, type: f.type })));
    if (!prep.ok || !prep.data) {
      setBusy(null);
      return setError(prep.message);
    }
    const { key, uploads, poster } = prep.data;
    setBusy(isVideo ? "Subiendo video…" : "Subiendo fotos…");
    const done: string[] = [];
    for (const [i, u] of uploads.entries()) if (await put(u.url, files[i]!, files[i]!.type || uploadType(files[i]!.name, "")?.mime || "")) done.push(u.path);
    if (!done.length) {
      setBusy(null);
      return setError("No se pudo subir el archivo. Revisa tu conexión e intenta de nuevo.");
    }
    let posterPath: string | null = null;
    if (isVideo && poster) {
      setBusy("Creando portada…");
      const blob = await posterFromVideo(files[0]!);
      if (blob && (await put(poster.url, blob, blob.type))) posterPath = poster.path;
    }
    setBusy("Guardando…");
    const r = await createSocialPost({ key, files: done, posterPath, permalink, caption, posted_at: date, metrics: { views, likes } });
    setBusy(null);
    if (!r.ok || !r.data) return setError(r.message);
    toast(r.message);
    onCreated(r.data.id);
  }

  return (
    <Sheet
      title="Agregar reel o post"
      testId="social-new"
      onClose={busy ? () => {} : onClose}
      footer={
        <>
          <button type="button" className={btn.secondary} onClick={onClose} disabled={Boolean(busy)}>Cancelar</button>
          <button type="button" className={btn.primary} onClick={submit} disabled={Boolean(busy)} aria-busy={Boolean(busy)}>{busy ?? "Subir y guardar"}</button>
        </>
      }
    >
      <div className={s.drop}>
        {preview ? (
          isVideo ? <video src={preview} className={s.dropPreview} muted playsInline controls /> : (
            // eslint-disable-next-line @next/next/no-img-element -- vista previa local (blob:)
            <img src={preview} alt="" className={s.dropPreview} />
          )
        ) : null}
        <label className={s.dropLabel}>
          <span><strong>{files.length ? `${files.length} archivo${files.length > 1 ? "s" : ""}` : "Elige el video o las fotos"}</strong><br />MP4 o MOV hasta 80 MB, o hasta 10 fotos (JPG, PNG, WEBP). Ideal vertical 9:16.</span>
          <input type="file" accept="video/mp4,video/quicktime,video/webm,image/jpeg,image/png,image/webp" multiple onChange={(e) => setFiles([...(e.target.files ?? [])])} data-testid="social-file" />
        </label>
      </div>
      <label className={s.field}>
        <span>Enlace del reel (Instagram, TikTok o Facebook)</span>
        <input className="input" type="url" inputMode="url" placeholder="https://www.instagram.com/reel/…" value={permalink} onChange={(e) => setPermalink(e.target.value)} />
      </label>
      <label className={s.field}>
        <span>Texto del post <small>(ayuda a sugerir el producto)</small></span>
        <textarea className="input input--area" rows={3} maxLength={2200} value={caption} onChange={(e) => setCaption(e.target.value)} />
      </label>
      <div className={s.row3}>
        <label className={s.field}><span>Fecha</span><input className="input" type="date" value={date} onChange={(e) => setDate(e.target.value)} /></label>
        <label className={s.field}><span>Vistas <small>(opcional)</small></span><input className="input" inputMode="numeric" placeholder="1200000" value={views} onChange={(e) => setViews(e.target.value.replace(/[^\d]/g, ""))} /></label>
        <label className={s.field}><span>Me gusta <small>(opcional)</small></span><input className="input" inputMode="numeric" value={likes} onChange={(e) => setLikes(e.target.value.replace(/[^\d]/g, ""))} /></label>
      </div>
      <p className={s.hint}>Queda oculta hasta que vincules el lente y la marques “En la tienda”.</p>
      {error ? <Banner tone="error">{error}</Banner> : null}
    </Sheet>
  );
}

/* ------------------------------ editar ------------------------------ */

type Linked = AdminProductLite & { is_primary: boolean };

function EditDialog({ post, autoBadge, onClose }: { post: AdminSocialPost; autoBadge: string; onClose: () => void }) {
  const router = useRouter();
  const { confirm, dialog } = useConfirm();
  const [products, setProducts] = useState<Linked[]>(post.products);
  const [suggestions, setSuggestions] = useState<AdminProductLite[]>(post.suggestions);
  const [q, setQ] = useState("");
  const [results, setResults] = useState<AdminProductLite[]>([]);
  const [badge, setBadge] = useState(post.badge_text);
  const [featured, setFeatured] = useState(post.featured);
  const [visible, setVisible] = useState(post.visible);
  const [permalink, setPermalink] = useState(post.permalink ?? "");
  const [caption, setCaption] = useState(post.caption);
  const [date, setDate] = useState(post.posted_at ? post.posted_at.slice(0, 10) : "");
  const [metrics, setMetrics] = useState<Record<string, string>>(() => Object.fromEntries(Object.entries(post.metrics).map(([k, v]) => [k, String(v)])));
  const [error, setError] = useState<string | null>(null);
  const [saving, startSave] = useTransition();
  const [suggesting, startSuggest] = useTransition();

  useEffect(() => {
    const term = q.trim();
    if (term.length < 2) return;
    const t = setTimeout(async () => setResults(await searchSocialProducts(term)), 250);
    return () => clearTimeout(t);
  }, [q]);

  const link = (p: AdminProductLite) => setProducts((cur) => (cur.some((x) => x.id === p.id) || cur.length >= 8 ? cur : [...cur, { ...p, is_primary: cur.length === 0 }]));
  const unlink = (id: string) => setProducts((cur) => {
    const next = cur.filter((x) => x.id !== id);
    if (next.length && !next.some((x) => x.is_primary)) next[0] = { ...next[0], is_primary: true };
    return next;
  });
  const makePrimary = (id: string) => setProducts((cur) => cur.map((x) => ({ ...x, is_primary: x.id === id })));

  function save() {
    setError(null);
    if (visible && !products.length) return setError("Vincula al menos un producto para mostrarla en la tienda.");
    startSave(async () => {
      const a = await setSocialPostProducts(post.id, products.map((p) => ({ productId: p.id, primary: p.is_primary })));
      if (!a.ok) return setError(a.message);
      const metricChanged = JSON.stringify(Object.fromEntries(Object.entries(metrics).filter(([, v]) => v !== ""))) !== JSON.stringify(Object.fromEntries(Object.entries(post.metrics).map(([k, v]) => [k, String(v)])));
      const b = await updateSocialPost(post.id, { badge_text: badge, featured, visible, permalink, caption, posted_at: date, ...(metricChanged ? { metrics } : {}) });
      if (!b.ok) return setError(b.message);
      toast(b.message);
      router.refresh();
      onClose();
    });
  }

  async function remove() {
    const ok = await confirm({ title: "¿Eliminar esta publicación?", body: <p>Se borra de la tienda junto con su video y fotos. El post en Instagram no se toca.</p>, confirmLabel: "Eliminar", danger: true });
    if (!ok) return;
    startSave(async () => {
      const r = await deleteSocialPost(post.id);
      toast(r.message, r.ok ? "ok" : "error");
      if (r.ok) {
        router.refresh();
        onClose();
      }
    });
  }

  function suggest(ai: boolean) {
    startSuggest(async () => {
      const r = await suggestForPost(post.id, ai);
      if (r.ok) setSuggestions((r.data ?? []).filter((p) => !products.some((x) => x.id === p.id)));
      toast(r.message, r.ok ? "ok" : "error");
    });
  }

  const preview = badge.trim() || autoBadge;
  const viewsText = viewsSuffix(Object.fromEntries(Object.entries(metrics).filter(([, v]) => v !== "").map(([k, v]) => [k, Number(v)])) as SocialMetrics);

  return (
    <Sheet
      title={post.products[0] ? `Reel · ${post.products[0].name}` : "Publicación nueva"}
      testId="social-editor"
      onClose={onClose}
      footer={
        <>
          <button type="button" className={btn.danger} onClick={remove} disabled={saving}>Eliminar</button>
          <span className={s.footSpacer} />
          <button type="button" className={btn.secondary} onClick={onClose} disabled={saving}>Cancelar</button>
          <button type="button" className={btn.primary} onClick={save} disabled={saving} aria-busy={saving}>{saving ? "Guardando…" : "Guardar"}</button>
        </>
      }
    >
      <div className={s.editGrid}>
        <div className={s.editMedia}>
          {post.videoUrl ? <video src={post.videoUrl} poster={post.posterUrl ?? undefined} controls muted playsInline preload="metadata" className={s.editVideo} /> : <Thumb post={post} />}
          {post.sync_note ? <p className={s.hint}>{post.sync_note}</p> : null}
        </div>
        <div className={s.editFields}>
          <fieldset className={s.group}>
            <legend>Productos en el reel</legend>
            {products.length ? (
              <ul className={s.linked}>
                {products.map((p) => (
                  <li key={p.id}>
                    {/* eslint-disable-next-line @next/next/no-img-element -- miniatura del catálogo */}
                    {p.image_url ? <img src={p.image_url} alt="" width={40} height={40} /> : <span className={s.noImg} />}
                    <span className={s.linkedName}>{p.name}<small>{p.sku}{p.active ? "" : " · oculto en la tienda"}</small></span>
                    <label className={s.radio}><input type="radio" name="primary" checked={p.is_primary} onChange={() => makePrimary(p.id)} /> Principal</label>
                    <button type="button" className={s.iconBtn} onClick={() => unlink(p.id)} aria-label={`Quitar ${p.name}`}><Icon name="close" /></button>
                  </li>
                ))}
              </ul>
            ) : <p className={s.hint}>Vincula el lente que aparece en el reel. El principal es el que se compra desde la portada.</p>}
            {suggestions.filter((x) => !products.some((p) => p.id === x.id)).length ? (
              <div className={s.suggestions}>
                <span>Sugeridos:</span>
                {suggestions.filter((x) => !products.some((p) => p.id === x.id)).map((x) => (
                  <button key={x.id} type="button" className={s.suggestChip} onClick={() => link(x)}><Icon name="plus" />{x.name}</button>
                ))}
              </div>
            ) : null}
            <div className={s.searchRow}>
              <input className="input input--sm" type="search" placeholder="Buscar por nombre, SKU o modelo" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Buscar producto para vincular" data-testid="social-product-search" />
              <button type="button" className={btn.plain} onClick={() => suggest(true)} disabled={suggesting}>{suggesting ? "Buscando…" : "Sugerir con IA"}</button>
            </div>
            {q.trim().length >= 2 && results.length ? (
              <ul className={s.results} aria-label="Resultados">
                {results.map((r) => (
                  <li key={r.id}>
                    <button type="button" onClick={() => { link(r); setQ(""); setResults([]); }} disabled={products.some((p) => p.id === r.id)}>
                      {/* eslint-disable-next-line @next/next/no-img-element -- miniatura del catálogo */}
                      {r.image_url ? <img src={r.image_url} alt="" width={32} height={32} /> : <span className={s.noImg} />}
                      <span>{r.name} <small>{r.sku}</small></span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}
          </fieldset>

          <fieldset className={s.group}>
            <legend>En la tienda</legend>
            <label className={s.switch}>
              <input type="checkbox" checked={visible} onChange={(e) => setVisible(e.target.checked)} data-testid="social-visible" />
              <span><strong>Mostrar en la tienda</strong><small>Ficha del producto (“Visto en Instagram”) y sección de reels de la portada.</small></span>
            </label>
            <label className={s.switch}>
              <input type="checkbox" checked={featured} onChange={(e) => setFeatured(e.target.checked)} />
              <span><strong>Destacado</strong><small>Para la sección de portada con “Destacados”.</small></span>
            </label>
            <label className={s.field}>
              <span>Texto del distintivo <small>(vacío = automático)</small></span>
              <input className="input" maxLength={80} placeholder={autoBadge} value={badge} onChange={(e) => setBadge(e.target.value)} />
            </label>
            <p className={s.badgePreview} aria-live="polite">{preview}{viewsText ? ` · ${viewsText}` : ""}</p>
          </fieldset>

          <fieldset className={s.group}>
            <legend>Publicación</legend>
            <label className={s.field}><span>Enlace</span><input className="input" type="url" placeholder="https://www.instagram.com/reel/…" value={permalink} onChange={(e) => setPermalink(e.target.value)} /></label>
            <label className={s.field}><span>Texto</span><textarea className="input input--area" rows={3} maxLength={2200} value={caption} onChange={(e) => setCaption(e.target.value)} /></label>
            <label className={s.field}><span>Fecha</span><input className="input" type="date" value={date} onChange={(e) => setDate(e.target.value)} /></label>
          </fieldset>

          <fieldset className={s.group}>
            <legend>Métricas</legend>
            <p className={s.hint}>{post.source === "manual" || post.source === "tiktok" ? "Escríbelas a mano (las ves en la app de Instagram o TikTok)." : `Se actualizan solas cada día${post.metrics_updated_at ? ` (última: ${formatDate(post.metrics_updated_at)})` : ""}; si las cambias aquí, la próxima sincronización las reemplaza.`}</p>
            <div className={s.metricsGrid}>
              {EDIT_METRICS.map((m) => (
                <label key={m.key} className={s.field}>
                  <span>{m.label}</span>
                  <input className="input input--sm" inputMode="numeric" value={metrics[m.key] ?? ""} onChange={(e) => setMetrics((cur) => ({ ...cur, [m.key]: e.target.value.replace(/[^\d]/g, "") }))} />
                </label>
              ))}
            </div>
          </fieldset>
          {error ? <Banner tone="error">{error}</Banner> : null}
        </div>
      </div>
      {dialog}
    </Sheet>
  );
}
