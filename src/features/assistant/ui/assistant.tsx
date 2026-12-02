"use client";
import { useCallback, useEffect, useId, useRef, useState, type DragEvent, type FormEvent, type KeyboardEvent } from "react";
import { SseParser } from "@/lib/ai/sse";
import { cn } from "@/lib/format";
import { MAX_ATTACHMENTS, MAX_MESSAGE_CHARS, MAX_MESSAGES, type AssistantEvent, type ConfirmResponse, type HistoryItem, type PreviewBlock, type Proposal, type ToolStatus } from "../types";
import { Markdown } from "./markdown";

/* ---------------------------------- tipos ---------------------------------- */

type Attachment = { url: string; name: string };
type ToolCard = { callId: string; name: string; label: string; status: ToolStatus; detail?: string };
type ProposalState = "pending" | "working" | "confirmed" | "cancelled" | "failed" | "expired";
type ProposalCard = Proposal & { state: ProposalState; result?: string };
type UIMessage = { id: string; role: "user" | "assistant"; text: string; attachments?: Attachment[]; tools?: ToolCard[]; proposals?: ProposalCard[]; error?: string };
type Upload = { localId: string; name: string; preview: string; status: "uploading" | "ready" | "error"; url?: string; error?: string };

const STORAGE_VERSION = "v1";
const MAX_STORED = 60;
const SUGGESTIONS = ["¿Cuánto vendimos los últimos 30 días?", "Productos visibles con stock 2 o menos", "Crea un código de 15% para enero", "Cambia la barra de anuncios"];

const uid = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`);

const STATE_LABEL: Record<ProposalState, string> = {
  pending: "Pendiente",
  working: "Aplicando…",
  confirmed: "Aplicado",
  cancelled: "Cancelada",
  failed: "No se aplicó",
  expired: "Vencida",
};

/** Lo que el modelo ve de cada propuesta en los turnos siguientes. */
function proposalNote(p: ProposalCard): string {
  return `\n[Propuesta "${p.summary}": ${STATE_LABEL[p.state]}${p.result ? ` — ${p.result}` : ""}]`;
}

function toPayload(messages: UIMessage[]): Array<{ role: "user" | "assistant"; content: string }> {
  return messages
    .map((m) => ({ role: m.role, content: (m.text + (m.proposals ?? []).map(proposalNote).join("")).slice(0, MAX_MESSAGE_CHARS) }))
    .filter((m) => m.content.trim() || m.role === "user")
    .slice(-MAX_MESSAGES);
}

/** Reduce fotos grandes en el navegador (límite de 4,5 MB por request en Vercel). */
async function shrink(file: File): Promise<Blob> {
  if (file.size < 1_500_000 || !/^image\/(jpeg|png|webp)$/.test(file.type)) return file;
  try {
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, 2000 / Math.max(bmp.width, bmp.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bmp.width * scale);
    canvas.height = Math.round(bmp.height * scale);
    canvas.getContext("2d")?.drawImage(bmp, 0, 0, canvas.width, canvas.height);
    bmp.close();
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", 0.9));
    return blob ?? file;
  } catch {
    return file;
  }
}

function loadStored(key: string): UIMessage[] {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as { messages?: UIMessage[] };
    const now = Date.now();
    return (parsed.messages ?? []).map((m) => ({
      ...m,
      // Lo que quedó a medias o vencido al recargar ya no se puede confirmar.
      proposals: m.proposals?.map((p) => (p.state === "pending" || p.state === "working") && new Date(p.expiresAt).getTime() <= now ? { ...p, state: "expired" } : p.state === "working" ? { ...p, state: "pending" } : p),
    }));
  } catch {
    return [];
  }
}

/* ------------------------------- componentes ------------------------------- */

function Preview({ blocks }: { blocks: PreviewBlock[] }) {
  return (
    <div className="asist-prev">
      {blocks.map((b, i) => {
        if (b.kind === "note") return <p key={i} className={cn("asist-prev__note", b.tone === "warn" && "is-warn")}>{b.text}</p>;
        if (b.kind === "images")
          return (
            <div key={i} className="asist-prev__imgs">
              {b.title ? <p className="asist-prev__title">{b.title}</p> : null}
              {/* Miniaturas de URLs arbitrarias (Storage/remotas): <img> plano a propósito. */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <div>{b.urls.map((u) => <img key={u} src={u} alt="" loading="lazy" />)}</div>
            </div>
          );
        if (b.kind === "fields")
          return (
            <dl key={i} className="asist-prev__fields">
              {b.title ? <p className="asist-prev__title">{b.title}</p> : null}
              {b.rows.map((r, j) => (
                <div key={j}>
                  <dt>{r.label}</dt>
                  <dd>
                    {r.before !== undefined ? <><s>{r.before ?? "—"}</s> <span aria-hidden="true">→</span><span className="sr-only">cambia a</span> </> : null}
                    <strong>{r.after}</strong>
                  </dd>
                </div>
              ))}
            </dl>
          );
        return (
          <div key={i} className="asist-prev__table">
            {b.title ? <p className="asist-prev__title">{b.title}</p> : null}
            <div className="asist-md__table">
              <table>
                <thead><tr>{b.columns.map((c) => <th key={c}>{c}</th>)}</tr></thead>
                <tbody>{b.rows.map((r, j) => <tr key={j}>{r.map((c, k) => <td key={k}>{c}</td>)}</tr>)}</tbody>
              </table>
            </div>
            {b.total !== undefined && b.total > b.rows.length ? <p className="asist-prev__more">Mostrando {b.rows.length} de {b.total}.</p> : null}
          </div>
        );
      })}
    </div>
  );
}

function ProposalView({ p, onDecide }: { p: ProposalCard; onDecide: (p: ProposalCard, d: "confirmar" | "cancelar") => void }) {
  const expires = new Date(p.expiresAt);
  const time = expires.toLocaleTimeString("es-CL", { hour: "2-digit", minute: "2-digit" });
  const open = p.state === "pending" || p.state === "working";
  return (
    <article className={cn("asist-card", `is-${p.state}`)} aria-label={`Propuesta: ${p.summary}`}>
      <header className="asist-card__head">
        <span className="asist-card__kicker">{p.title}</span>
        <span className={cn("asist-card__state", `is-${p.state}`)}>{STATE_LABEL[p.state]}</span>
      </header>
      <p className="asist-card__summary">{p.summary}</p>
      <Preview blocks={p.preview} />
      {p.result ? <p className={cn("asist-card__result", p.state === "failed" && "is-bad")} role="status">{p.result}</p> : null}
      {open ? (
        <div className="asist-card__actions">
          <button type="button" className="asist-btn asist-btn--dark" disabled={p.state === "working"} onClick={() => onDecide(p, "confirmar")}>
            {p.state === "working" ? "Aplicando…" : "Confirmar"}
          </button>
          <button type="button" className="asist-btn" disabled={p.state === "working"} onClick={() => onDecide(p, "cancelar")}>Cancelar</button>
          <small>Vence a las {time}</small>
        </div>
      ) : null}
    </article>
  );
}

type HistoryState = { status: "loading" | "ready" | "error"; items: HistoryItem[]; error?: string };

async function fetchHistory(): Promise<HistoryState> {
  try {
    const res = await fetch("/api/admin/asistente/historial", { cache: "no-store" });
    const body = (await res.json()) as { items?: HistoryItem[]; error?: string };
    if (!res.ok || !body.items) throw new Error(body.error ?? "No se pudo cargar el historial.");
    return { status: "ready", items: body.items };
  } catch (e) {
    return { status: "error", items: [], error: e instanceof Error ? e.message : "No se pudo cargar el historial." };
  }
}

function History({ active }: { active: boolean }) {
  const [state, setState] = useState<HistoryState>({ status: "loading", items: [] });
  // Al activarse la pestaña se muestra "Cargando…" ajustando el estado en el render (no en el efecto).
  const [prevActive, setPrevActive] = useState(false);
  if (active !== prevActive) {
    setPrevActive(active);
    if (active) setState((s) => ({ ...s, status: "loading" }));
  }
  const load = () => {
    setState((s) => ({ ...s, status: "loading" }));
    void fetchHistory().then(setState);
  };
  useEffect(() => {
    if (active) void fetchHistory().then(setState);
  }, [active]);

  if (state.status === "loading") return <p className="asist-empty" role="status">Cargando historial…</p>;
  if (state.status === "error")
    return (
      <div className="asist-empty" role="alert">
        <p>{state.error}</p>
        <button type="button" className="asist-btn" onClick={load}>Reintentar</button>
      </div>
    );
  if (!state.items.length) return <p className="asist-empty">Aún no hay cambios hechos con el asistente.</p>;
  return (
    <ol className="asist-hist">
      {state.items.map((h) => (
        <li key={h.id} className={cn(!h.ok && "is-bad")}>
          <div className="asist-hist__top">
            <strong>{h.label}</strong>
            <span>{h.ok ? "Aplicado" : "Falló"}</span>
          </div>
          <p>{h.summary}</p>
          {h.message ? <p className="asist-hist__msg">{h.message}</p> : null}
          <small>{new Date(h.createdAt).toLocaleString("es-CL", { dateStyle: "short", timeStyle: "short" })} · {h.userEmail}</small>
        </li>
      ))}
    </ol>
  );
}

const ChatIcon = () => (
  <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M20 12.5a7.5 7.5 0 0 1-11.2 6.5L4 20l1.1-4.4A7.5 7.5 0 1 1 20 12.5Z" />
    <path d="M9 11.5h.01M12.5 11.5h.01M16 11.5h.01" strokeWidth="2.2" />
  </svg>
);
const CloseIcon = () => (
  <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg>
);
const ClipIcon = () => (
  <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m20 11.5-7.8 7.8a5 5 0 0 1-7.1-7.1l8.2-8.2a3.3 3.3 0 0 1 4.7 4.7l-8.2 8.2a1.7 1.7 0 0 1-2.4-2.4l7.4-7.4" /></svg>
);

/* --------------------------------- burbuja --------------------------------- */

export function AdminAssistant({ userId }: { userId: string }) {
  const storageKey = `allister.asistente.${STORAGE_VERSION}:${userId}`;
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<"chat" | "historial">("chat");
  const [messages, setMessages] = useState<UIMessage[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [input, setInput] = useState("");
  const [uploads, setUploads] = useState<Upload[]>([]);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [dragging, setDragging] = useState(false);
  const bubbleRef = useRef<HTMLButtonElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const logRef = useRef<HTMLDivElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const panelId = useId();
  const titleId = useId();

  // Conversación guardada por admin en este navegador.
  useEffect(() => {
    setMessages(loadStored(storageKey));
    setLoaded(true);
  }, [storageKey]);
  useEffect(() => {
    if (!loaded) return;
    try {
      localStorage.setItem(storageKey, JSON.stringify({ messages: messages.slice(-MAX_STORED) }));
    } catch {
      // almacenamiento lleno o bloqueado: la conversación sigue en memoria
    }
  }, [messages, loaded, storageKey]);

  useEffect(() => () => abortRef.current?.abort(), []);

  const close = useCallback(() => {
    setOpen(false);
    requestAnimationFrame(() => bubbleRef.current?.focus());
  }, []);

  useEffect(() => {
    if (!open) return;
    document.documentElement.classList.add("asist-open");
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        close();
      }
    };
    document.addEventListener("keydown", onKey);
    requestAnimationFrame(() => inputRef.current?.focus());
    return () => {
      document.removeEventListener("keydown", onKey);
      document.documentElement.classList.remove("asist-open");
    };
  }, [open, close]);

  // Mantiene la vista abajo mientras llega la respuesta.
  useEffect(() => {
    const el = logRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, open, tab]);

  const patchLast = (fn: (m: UIMessage) => UIMessage) =>
    setMessages((ms) => {
      const copy = [...ms];
      const i = copy.length - 1;
      if (i >= 0 && copy[i].role === "assistant") copy[i] = fn(copy[i]);
      return copy;
    });

  const applyEvent = (e: AssistantEvent) => {
    if (e.type === "text") patchLast((m) => ({ ...m, text: m.text + e.delta }));
    else if (e.type === "tool") {
      setStatus(e.status === "running" ? `Consultando: ${e.label}…` : "");
      patchLast((m) => {
        const tools = [...(m.tools ?? [])];
        const i = tools.findIndex((t) => t.callId === e.callId);
        const card: ToolCard = { callId: e.callId, name: e.name, label: e.label, status: e.status, detail: e.detail };
        if (i >= 0) tools[i] = card;
        else tools.push(card);
        return { ...m, tools };
      });
    } else if (e.type === "proposal") patchLast((m) => ({ ...m, proposals: [...(m.proposals ?? []), { ...e.proposal, state: "pending" }] }));
    else if (e.type === "error") patchLast((m) => ({ ...m, error: e.message }));
  };

  async function send(text: string) {
    const ready = uploads.filter((u) => u.status === "ready" && u.url).map((u) => ({ url: u.url as string, name: u.name }));
    const content = text.trim();
    if ((!content && !ready.length) || busy) return;
    const userMsg: UIMessage = { id: uid(), role: "user", text: content || "(fotos adjuntas)", attachments: ready.length ? ready : undefined };
    const history = [...messages, userMsg];
    setMessages([...history, { id: uid(), role: "assistant", text: "" }]);
    setInput("");
    setUploads([]);
    setBusy(true);
    setStatus("Pensando…");
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    try {
      const res = await fetch("/api/admin/asistente", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ messages: toPayload(history), attachments: ready }),
        signal: ctrl.signal,
      });
      if (!res.ok || !res.body) {
        let msg = "El asistente no respondió. Intenta de nuevo.";
        try {
          msg = ((await res.json()) as { error?: string }).error ?? msg;
        } catch {
          // sin cuerpo JSON
        }
        if (res.status === 401) msg = "Tu sesión expiró. Vuelve a entrar al panel.";
        patchLast((m) => ({ ...m, error: msg }));
        return;
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      const parser = new SseParser();
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        for (const data of parser.push(decoder.decode(value, { stream: true }))) {
          try {
            applyEvent(JSON.parse(data) as AssistantEvent);
          } catch {
            // evento malformado: se ignora
          }
        }
      }
    } catch (e) {
      if (!(e instanceof DOMException && e.name === "AbortError")) patchLast((m) => ({ ...m, error: "Se cortó la conexión con el asistente." }));
      else patchLast((m) => ({ ...m, text: m.text || "(Detenido)" }));
    } finally {
      abortRef.current = null;
      setBusy(false);
      setStatus("Respuesta lista.");
    }
  }

  async function decide(p: ProposalCard, decision: "confirmar" | "cancelar") {
    const setP = (patch: Partial<ProposalCard>) =>
      setMessages((ms) => ms.map((m) => (m.proposals?.some((x) => x.id === p.id) ? { ...m, proposals: m.proposals.map((x) => (x.id === p.id ? { ...x, ...patch } : x)) } : m)));
    setP({ state: "working" });
    try {
      const res = await fetch("/api/admin/asistente/confirmar", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: p.id, decision }) });
      const body = (await res.json()) as Partial<ConfirmResponse> & { error?: string };
      if (res.status === 409 || body.status === "unavailable") setP({ state: "expired", result: body.message });
      else if (!res.ok && !body.status) setP({ state: "pending", result: body.error ?? "No se pudo procesar. Intenta de nuevo." });
      else setP({ state: body.status === "confirmed" ? "confirmed" : body.status === "cancelled" ? "cancelled" : "failed", result: body.message });
      setStatus(body.message ?? "");
      // El editor "Personalizar tienda" escucha esto para mostrar al tiro los borradores que dejó el asistente.
      if (body.status === "confirmed") window.dispatchEvent(new Event("cms:changed"));
    } catch {
      setP({ state: "pending", result: "Sin conexión. Intenta de nuevo." });
    }
  }

  async function addFiles(files: FileList | File[]) {
    const list = Array.from(files).filter((f) => f.type.startsWith("image/")).slice(0, MAX_ATTACHMENTS - uploads.length);
    for (const f of list) {
      const localId = uid();
      setUploads((u) => [...u, { localId, name: f.name, preview: URL.createObjectURL(f), status: "uploading" }]);
      try {
        const blob = await shrink(f);
        const fd = new FormData();
        fd.set("file", blob, f.name.replace(/\.\w+$/, "") + (blob.type === "image/jpeg" && blob !== f ? ".jpg" : f.name.match(/\.\w+$/)?.[0] ?? ""));
        const res = await fetch("/api/admin/asistente/adjuntos", { method: "POST", body: fd });
        const body = (await res.json()) as { url?: string; error?: string };
        if (!res.ok || !body.url) throw new Error(body.error ?? "No se pudo subir.");
        setUploads((u) => u.map((x) => (x.localId === localId ? { ...x, status: "ready", url: body.url } : x)));
      } catch (e) {
        setUploads((u) => u.map((x) => (x.localId === localId ? { ...x, status: "error", error: e instanceof Error ? e.message : "No se pudo subir." } : x)));
      }
    }
  }

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    void send(input);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void send(input);
    }
  };
  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDragging(false);
    if (e.dataTransfer.files.length) void addFiles(e.dataTransfer.files);
  };
  const reset = () => {
    abortRef.current?.abort();
    setMessages([]);
    setUploads([]);
    setStatus("Conversación nueva.");
    inputRef.current?.focus();
  };

  const uploading = uploads.some((u) => u.status === "uploading");

  return (
    <>
      <button
        ref={bubbleRef}
        type="button"
        className={cn("asist-bubble", open && "is-hidden")}
        aria-label="Abrir asistente"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen(true)}
      >
        <ChatIcon />
      </button>

      <section
        id={panelId}
        className={cn("asist-panel", open && "is-open", dragging && "is-drag")}
        role="dialog"
        aria-modal="false"
        aria-labelledby={titleId}
        hidden={!open}
        onDragOver={(e) => {
          if (tab !== "chat") return;
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={(e) => {
          if (e.currentTarget === e.target) setDragging(false);
        }}
        onDrop={onDrop}
      >
        <header className="asist-panel__head">
          <div>
            <h2 id={titleId} className="asist-panel__title">Asistente</h2>
            <p className="asist-panel__sub">Consulta y prepara cambios. Nada se aplica sin tu confirmación.</p>
          </div>
          <button type="button" className="asist-icon" aria-label="Cerrar asistente" onClick={close}><CloseIcon /></button>
        </header>
        <div className="asist-tabs" role="group" aria-label="Vista">
          <button type="button" aria-pressed={tab === "chat"} onClick={() => setTab("chat")}>Chat</button>
          <button type="button" aria-pressed={tab === "historial"} onClick={() => setTab("historial")}>Historial</button>
          {tab === "chat" && messages.length ? <button type="button" className="asist-tabs__new" onClick={reset}>Nueva conversación</button> : null}
        </div>

        <div className="asist-log" ref={logRef}>
          {tab === "historial" ? (
            <History active={open && tab === "historial"} />
          ) : messages.length === 0 ? (
            <div className="asist-welcome">
              <p>Hola. Puedo revisar ventas, pedidos, productos y correos, y preparar cambios de precios, stock, descuentos, anuncios, banners de colecciones y correos.</p>
              <p className="asist-welcome__hint">Adjunta fotos con el clip o arrastrándolas aquí para crear productos o cambiar banners.</p>
              <div className="asist-sugs">
                {SUGGESTIONS.map((s) => <button key={s} type="button" onClick={() => void send(s)}>{s}</button>)}
              </div>
            </div>
          ) : (
            messages.map((m, i) => (
              <div key={m.id} className={cn("asist-msg", `asist-msg--${m.role}`)}>
                {/* Adjuntos subidos por el usuario (URLs dinámicas): <img> plano a propósito. */}
                {/* eslint-disable-next-line @next/next/no-img-element */}
                {m.attachments?.length ? <div className="asist-msg__imgs">{m.attachments.map((a) => <img key={a.url} src={a.url} alt={a.name} />)}</div> : null}
                {m.tools?.length ? (
                  <ul className="asist-tools" aria-label="Consultas">
                    {m.tools.map((t) => (
                      <li key={t.callId} className={`is-${t.status}`} title={t.detail}>
                        <span aria-hidden="true">{t.status === "running" ? "…" : t.status === "ok" ? "✓" : "!"}</span> {t.label}
                        {t.status === "error" && t.detail ? <em> · {t.detail}</em> : null}
                      </li>
                    ))}
                  </ul>
                ) : null}
                {m.role === "user" ? <p className="asist-msg__text">{m.text}</p> : m.text ? <Markdown text={m.text} /> : busy && i === messages.length - 1 && !m.error ? <p className="asist-typing" aria-hidden="true"><span /><span /><span /></p> : null}
                {m.proposals?.map((p) => <ProposalView key={p.id} p={p} onDecide={decide} />)}
                {m.error ? <p className="asist-msg__error" role="alert">{m.error}</p> : null}
              </div>
            ))
          )}
        </div>
        <p className="sr-only" role="status" aria-live="polite">{status}</p>

        {tab === "chat" ? (
          <form className="asist-compose" onSubmit={onSubmit}>
            {uploads.length ? (
              <ul className="asist-uploads" aria-label="Fotos adjuntas">
                {uploads.map((u) => (
                  <li key={u.localId} className={`is-${u.status}`}>
                    {/* Vista previa local (blob:) antes de subir: next/image no aplica. */}
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={u.preview} alt="" />
                    <span className="sr-only">{u.name}</span>
                    {u.status === "uploading" ? <span className="asist-uploads__state">Subiendo…</span> : null}
                    {u.status === "error" ? <span className="asist-uploads__state" role="alert">{u.error}</span> : null}
                    <button type="button" aria-label={`Quitar ${u.name}`} onClick={() => setUploads((x) => x.filter((y) => y.localId !== u.localId))}>×</button>
                  </li>
                ))}
              </ul>
            ) : null}
            <div className="asist-compose__row">
              <button type="button" className="asist-icon" aria-label="Adjuntar fotos" disabled={uploads.length >= MAX_ATTACHMENTS} onClick={() => fileRef.current?.click()}><ClipIcon /></button>
              <input
                ref={fileRef}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                multiple
                hidden
                onChange={(e) => {
                  if (e.target.files) void addFiles(e.target.files);
                  e.target.value = "";
                }}
              />
              <label className="sr-only" htmlFor={`${panelId}-input`}>Mensaje para el asistente</label>
              <textarea
                id={`${panelId}-input`}
                ref={inputRef}
                className="asist-compose__input"
                rows={1}
                maxLength={4000}
                placeholder="Pregunta o pide un cambio…"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={onKeyDown}
              />
              {busy ? (
                <button type="button" className="asist-btn" onClick={() => abortRef.current?.abort()}>Detener</button>
              ) : (
                <button type="submit" className="asist-btn asist-btn--dark" disabled={uploading || (!input.trim() && !uploads.some((u) => u.status === "ready"))}>Enviar</button>
              )}
            </div>
            {dragging ? <p className="asist-drop" aria-hidden="true">Suelta las fotos para adjuntarlas</p> : null}
          </form>
        ) : null}
      </section>
    </>
  );
}
