"use client";
import { useActionState, useEffect, useRef, useState, useTransition } from "react";
import { Banner, Btn, Field, Input, Select, Textarea } from "@/components/ui";
import { initialFormState, type FormState } from "@/lib/form-state";
import { disconnectGoogle, previewMailTemplate, resetMailTemplate, saveMailProvider, saveMailSender, saveMailTemplate, sendMailTest, toggleMailTemplate } from "../actions";
import type { MailProvider, MailTemplateKey, MailTemplateOverrides } from "../types";

type Copy = { subject: string; heading: string; intro: string };

/* ---------- conexión ---------- */

export function DisconnectGoogleButton({ email }: { email: string }) {
  const [state, setState] = useState<FormState>(initialFormState);
  const [pending, start] = useTransition();
  return (
    <div className="mconn__actions">
      <Btn
        type="button"
        variant="ghost"
        className="btn--danger"
        loading={pending}
        onClick={() => {
          if (confirm(`¿Desconectar ${email}? Los correos de pedidos dejarán de salir desde esta cuenta.`)) start(async () => setState(await disconnectGoogle()));
        }}
      >
        Desconectar
      </Btn>
      {state.status === "error" && state.message ? <Banner tone="error">{state.message}</Banner> : null}
    </div>
  );
}

export function CopyField({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="mcopy">
      <code className="mcopy__value" aria-label={label}>{value}</code>
      <button
        type="button"
        className="chip chip--sm"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(value);
            setCopied(true);
            setTimeout(() => setCopied(false), 1800);
          } catch {
            setCopied(false);
          }
        }}
      >
        {copied ? "Copiado" : "Copiar"}
      </button>
      <span className="sr-only" role="status">{copied ? "Copiado al portapapeles" : ""}</span>
    </div>
  );
}

/* ---------- remitente ---------- */

export function MailSenderForm({ fromName, replyTo, notifyEmails, placeholderReply }: { fromName: string; replyTo: string | null; notifyEmails: string[]; placeholderReply: string }) {
  const [state, action, pending] = useActionState(saveMailSender, initialFormState);
  const fe = state.fieldErrors ?? {};
  return (
    <form action={action} className="aform" noValidate>
      <div>
        <h2 className="h4">Remitente</h2>
        <p className="muted">Cómo aparecen los correos en la bandeja del cliente.</p>
      </div>
      <div className="aform__grid">
        <Field label="Nombre del remitente" name="from_name" error={fe.from_name}>
          <Input name="from_name" defaultValue={fromName} required maxLength={80} autoComplete="off" error={fe.from_name} />
        </Field>
        <Field label="Responder a (opcional)" name="reply_to" hint="Si lo dejas vacío, las respuestas llegan a la cuenta conectada." error={fe.reply_to}>
          <Input name="reply_to" type="email" inputMode="email" autoComplete="off" placeholder={placeholderReply} defaultValue={replyTo ?? ""} error={fe.reply_to} />
        </Field>
      </div>
      <Field label="Destinatarios del aviso de venta" name="notify_emails" hint="Uno por línea o separados por coma. Máximo 10." error={fe.notify_emails}>
        <Textarea name="notify_emails" rows={3} inputMode="email" placeholder="ventas@allister-eyewear.com" defaultValue={notifyEmails.join("\n")} error={fe.notify_emails} />
      </Field>
      {state.message ? <Banner tone={state.status === "success" ? "success" : "error"}>{state.message}</Banner> : null}
      <Btn type="submit" loading={pending}>Guardar remitente</Btn>
    </form>
  );
}

/* ---------- proveedor ---------- */

export function MailProviderForm({ provider, klaviyoReady }: { provider: MailProvider; klaviyoReady: boolean }) {
  const [state, action, pending] = useActionState(saveMailProvider, initialFormState);
  const [value, setValue] = useState<MailProvider>(provider);
  const fe = state.fieldErrors ?? {};
  return (
    <form action={action} className="aform" noValidate>
      <div>
        <h2 className="h4">Proveedor de envío</h2>
        <p className="muted">Quién envía los correos de cada pedido al cliente. El aviso interno de venta siempre sale por Gmail.</p>
      </div>
      <Field label="Enviar correos con" name="provider" error={fe.provider}>
        <Select name="provider" value={value} onChange={(e) => setValue(e.target.value === "klaviyo" ? "klaviyo" : "gmail")} error={fe.provider}>
          <option value="gmail">Gmail (cuenta conectada)</option>
          <option value="klaviyo">Klaviyo (Flows)</option>
        </Select>
      </Field>
      {value === "gmail" ? (
        <p className="muted">La tienda arma y envía cada correo desde la cuenta de Google conectada, con las plantillas de abajo.</p>
      ) : (
        <div className="stack">
          <p className="muted">
            La tienda registra en Klaviyo un evento por estado (“Allister Pedido Recibido”, “Allister Pago Confirmado”, “Allister Pedido Preparando”, “Allister Pedido Enviado”, “Allister Pedido Entregado”, “Allister Pedido Cancelado”) con todos los datos del pedido, y un Flow de Klaviyo envía el correo con su plantilla. Los textos de las plantillas de abajo (título e introducción) viajan en el evento.
          </p>
          <p className="muted">
            Si Klaviyo no está configurado o rechaza el evento, el correo sale igual por Gmail. Antes de activarlo, crea plantillas y Flows con <code>npm run klaviyo:setup</code>, pon los Flows en vivo y pide a Klaviyo aprobar los mensajes como <strong>transaccionales</strong>: sin esa aprobación Klaviyo solo envía a quienes aceptaron recibir marketing, y el resto de los clientes no recibiría su correo.
          </p>
          {!klaviyoReady ? <Banner tone="warn">Falta <code>KLAVIYO_PRIVATE_KEY</code> en el servidor: mientras tanto todo sale por Gmail.</Banner> : null}
        </div>
      )}
      {state.message ? <Banner tone={state.status === "success" ? "success" : "error"}>{state.message}</Banner> : null}
      <Btn type="submit" loading={pending}>Guardar proveedor</Btn>
    </form>
  );
}

/* ---------- plantillas ---------- */

function TemplateSwitch({ templateKey, enabled, label }: { templateKey: MailTemplateKey; enabled: boolean; label: string }) {
  const [on, setOn] = useState(enabled);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <div className="mtpl__switchwrap">
      <label className={`mswitch${pending ? " is-pending" : ""}`}>
        <input
          type="checkbox"
          role="switch"
          checked={on}
          disabled={pending}
          aria-label={`Enviar “${label}”`}
          onChange={(e) => {
            const next = e.target.checked;
            setOn(next);
            setError(null);
            start(async () => {
              const r = await toggleMailTemplate(templateKey, next);
              if (r.status === "error") {
                setOn(!next);
                setError(r.message ?? "No se pudo cambiar.");
              }
            });
          }}
        />
        <span className="mswitch__track" aria-hidden="true"><span className="mswitch__thumb" /></span>
        <span className="mswitch__text">{on ? "Activo" : "Apagado"}</span>
      </label>
      {error ? <small className="mtpl__err" role="alert">{error}</small> : null}
    </div>
  );
}

function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

function TemplatePreview({ templateKey, copy }: { templateKey: MailTemplateKey; copy: Copy }) {
  const debounced = useDebounced(copy, 350);
  const [result, setResult] = useState<{ subject: string; html: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  // "Cargando" se deriva: la última respuesta recibida no corresponde a la plantilla/copy actuales.
  const [settled, setSettled] = useState<{ key: MailTemplateKey; copy: Copy } | null>(null);
  const loading = settled?.key !== templateKey || settled.copy !== debounced;
  const [mobile, setMobile] = useState(false);
  const seq = useRef(0);

  useEffect(() => {
    const id = ++seq.current;
    previewMailTemplate(templateKey, debounced)
      .then((r) => {
        if (id !== seq.current) return;
        if (r.ok) {
          setResult({ subject: r.subject, html: r.html });
          setError(null);
        } else setError(r.message);
      })
      .catch(() => id === seq.current && setError("No se pudo generar la vista previa."))
      .finally(() => id === seq.current && setSettled({ key: templateKey, copy: debounced }));
  }, [templateKey, debounced]);

  return (
    <div className="mprev">
      <div className="mprev__bar">
        <p className="mprev__subject" title={result?.subject}>
          <small>Asunto</small>
          <span>{result?.subject ?? "…"}</span>
        </p>
        <div className="mprev__modes" role="group" aria-label="Ancho de la vista previa">
          <button type="button" className={`chip chip--sm${!mobile ? " is-on" : ""}`} aria-pressed={!mobile} onClick={() => setMobile(false)}>Escritorio</button>
          <button type="button" className={`chip chip--sm${mobile ? " is-on" : ""}`} aria-pressed={mobile} onClick={() => setMobile(true)}>Móvil</button>
        </div>
      </div>
      {error ? <Banner tone="error">{error}</Banner> : null}
      <div className={`mprev__frame${mobile ? " is-mobile" : ""}${loading ? " is-loading" : ""}`} aria-busy={loading}>
        {result ? <iframe title="Vista previa del correo con datos de ejemplo" srcDoc={result.html} sandbox="" loading="lazy" /> : <div className="mprev__ph"><span className="spinner" aria-hidden="true" /> Cargando vista previa…</div>}
      </div>
      <p className="mprev__note">Vista previa con un pedido de ejemplo (#1042, Camila Rojas).</p>
    </div>
  );
}

function TestSend({ templateKey, copy, defaultTo }: { templateKey: MailTemplateKey; copy: Copy; defaultTo: string }) {
  const [state, action, pending] = useActionState(sendMailTest, initialFormState);
  const fieldId = `test_to-${templateKey}`;
  return (
    <form action={action} className="mtest" noValidate>
      <input type="hidden" name="key" value={templateKey} />
      <input type="hidden" name="subject" value={copy.subject} />
      <input type="hidden" name="heading" value={copy.heading} />
      <input type="hidden" name="intro" value={copy.intro} />
      <Field label="Enviar prueba a" name={fieldId} error={state.fieldErrors?.test_to}>
        <div className="mtest__row">
          <Input id={fieldId} name="test_to" type="email" inputMode="email" autoComplete="email" defaultValue={defaultTo} required error={state.fieldErrors?.test_to} />
          <Btn type="submit" variant="ghost" loading={pending}>Enviar prueba</Btn>
        </div>
      </Field>
      {state.message ? <Banner tone={state.status === "success" ? "success" : "error"}>{state.message}</Banner> : null}
    </form>
  );
}

function TemplateEditor({ templateKey, defaults, overrides, testTo }: { templateKey: MailTemplateKey; defaults: Copy; overrides: MailTemplateOverrides | undefined; testTo: string }) {
  const initial: Copy = { subject: overrides?.subject ?? defaults.subject, heading: overrides?.heading ?? defaults.heading, intro: overrides?.intro ?? defaults.intro };
  const [copy, setCopy] = useState<Copy>(initial);
  const [state, action, pending] = useActionState(saveMailTemplate, initialFormState);
  const [reset, setReset] = useState<FormState>(initialFormState);
  const [resetting, startReset] = useTransition();
  const fe = state.fieldErrors ?? {};
  const id = (f: string) => `${templateKey}-${f}`;
  const isDefault = copy.subject === defaults.subject && copy.heading === defaults.heading && copy.intro === defaults.intro;
  const set = (k: keyof Copy) => (e: { target: { value: string } }) => setCopy((c) => ({ ...c, [k]: e.target.value }));
  const message = reset.message && reset.status !== "idle" ? reset : state;

  return (
    <div className="mtpl__body">
      <div className="mtpl__form">
        <form action={action} className="mtpl__fields" noValidate>
          <input type="hidden" name="key" value={templateKey} />
          <Field label="Asunto" name={id("subject")} error={fe.subject}>
            <Input id={id("subject")} name="subject" value={copy.subject} onChange={set("subject")} maxLength={200} error={fe.subject} />
          </Field>
          <Field label="Título" name={id("heading")} error={fe.heading}>
            <Input id={id("heading")} name="heading" value={copy.heading} onChange={set("heading")} maxLength={200} error={fe.heading} />
          </Field>
          <Field label="Introducción" name={id("intro")} hint="Puedes usar {numero} (N.º de pedido) y {nombre} (primer nombre del cliente)." error={fe.intro}>
            <Textarea id={id("intro")} name="intro" rows={4} value={copy.intro} onChange={set("intro")} maxLength={2000} error={fe.intro} />
          </Field>
          {message.message ? <Banner tone={message.status === "success" ? "success" : "error"}>{message.message}</Banner> : null}
          <div className="mtpl__actions">
            <Btn type="submit" loading={pending} onClick={() => setReset(initialFormState)}>Guardar textos</Btn>
            <button
              type="button"
              className="link-underline"
              disabled={isDefault || resetting}
              aria-busy={resetting}
              onClick={() => {
                if (!confirm("¿Volver al texto por defecto de esta plantilla?")) return;
                startReset(async () => {
                  const r = await resetMailTemplate(templateKey);
                  if (r.status === "success") setCopy(defaults);
                  setReset(r);
                });
              }}
            >
              {resetting ? "Restaurando…" : "Restaurar texto por defecto"}
            </button>
          </div>
        </form>
        <TestSend templateKey={templateKey} copy={copy} defaultTo={testTo} />
      </div>
      <TemplatePreview templateKey={templateKey} copy={copy} />
    </div>
  );
}

export function MailTemplateCard({
  templateKey,
  label,
  when,
  audience,
  enabled,
  defaults,
  overrides,
  testTo,
}: {
  templateKey: MailTemplateKey;
  label: string;
  when: string;
  audience: "cliente" | "interno";
  enabled: boolean;
  defaults: Copy;
  overrides: MailTemplateOverrides | undefined;
  testTo: string;
}) {
  const [open, setOpen] = useState(false);
  const customized = Boolean(overrides && Object.keys(overrides).length);
  return (
    <article className="mtpl">
      <div className="mtpl__head">
        <div className="mtpl__title">
          <h3 className="h4">
            {label} <span className={`mtpl__aud mtpl__aud--${audience}`}>{audience === "cliente" ? "Cliente" : "Interno"}</span>
            {customized ? <span className="mtpl__aud">Texto editado</span> : null}
          </h3>
          <p className="muted">{when}</p>
        </div>
        <TemplateSwitch templateKey={templateKey} enabled={enabled} label={label} />
      </div>
      <details className="mtpl__edit" onToggle={(e) => setOpen(e.currentTarget.open)}>
        <summary>Editar textos, vista previa y prueba</summary>
        {open ? <TemplateEditor templateKey={templateKey} defaults={defaults} overrides={overrides} testTo={testTo} /> : null}
      </details>
    </article>
  );
}
