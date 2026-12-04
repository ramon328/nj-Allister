import "server-only";
import crypto from "node:crypto";

// Flow (flow.cl): Webpay, tarjetas de crédito/débito, transferencia y otros medios.
// Sin SDK: llamadas directas a la API REST firmadas con HMAC-SHA256.
// Docs: https://developers.flow.cl/api
//
// Firma: todos los parámetros salvo `s`, ordenados por nombre, concatenados
// nombre+valor sin separadores, HMAC-SHA256 con la secretKey, en hex → `s`.

const apiUrl = () => (process.env.FLOW_API_URL || "https://www.flow.cl/api").replace(/\/+$/, "");

function credentials(): { apiKey: string; secretKey: string } {
  const apiKey = process.env.FLOW_API_KEY;
  const secretKey = process.env.FLOW_SECRET_KEY;
  if (!apiKey || !secretKey) throw new Error("FLOW_API_KEY / FLOW_SECRET_KEY no configuradas");
  return { apiKey, secretKey };
}

export const flowConfigured = () => Boolean(process.env.FLOW_API_KEY && process.env.FLOW_SECRET_KEY);

type Params = Record<string, string>;

function signed(params: Params): URLSearchParams {
  const { apiKey, secretKey } = credentials();
  const all: Params = { ...params, apiKey };
  const toSign = Object.keys(all).sort().map((k) => `${k}${all[k]}`).join("");
  const s = crypto.createHmac("sha256", secretKey).update(toSign).digest("hex");
  return new URLSearchParams({ ...all, s });
}

export type FlowError = { code?: number; message?: string };

async function flowCall<T>(method: "GET" | "POST", path: string, params: Params): Promise<{ ok: boolean; status: number; data: T | null; error: FlowError | null }> {
  try {
    const body = signed(params);
    const res =
      method === "GET"
        ? await fetch(`${apiUrl()}${path}?${body}`, { cache: "no-store", signal: AbortSignal.timeout(12_000) })
        : await fetch(`${apiUrl()}${path}`, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body, cache: "no-store", signal: AbortSignal.timeout(15_000) });
    const json = (await res.json().catch(() => null)) as unknown;
    if (!res.ok) return { ok: false, status: res.status, data: null, error: (json as FlowError | null) ?? null };
    return { ok: true, status: res.status, data: json as T, error: null };
  } catch (e) {
    console.error("[flow]", path, e instanceof Error ? e.message : e);
    return { ok: false, status: 0, data: null, error: null };
  }
}

/** Largo máximo de commerceOrder en Flow. */
const COMMERCE_ORDER_MAX = 45;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * commerceOrder de un pedido. El primer intento usa el id del pedido; si hay que
 * re-crear el cobro (cambió el monto) se agrega un sufijo para no chocar con el
 * anterior. El id del pedido siempre son los primeros 36 caracteres.
 */
export function flowCommerceOrder(orderId: string, suffix?: string): string {
  return (suffix ? `${orderId}.${suffix}` : orderId).slice(0, COMMERCE_ORDER_MAX);
}

/** Id del pedido a partir de un commerceOrder de Flow (o null si no es nuestro). */
export function orderIdFromCommerceOrder(commerceOrder: string | null | undefined): string | null {
  const id = (commerceOrder ?? "").slice(0, 36);
  return UUID.test(id) ? id.toLowerCase() : null;
}

/** Token de Flow guardado en la URL de pago (`…?token=…`). */
export function flowTokenFromUrl(paymentUrl: string | null | undefined): string | null {
  if (!paymentUrl) return null;
  try {
    const t = new URL(paymentUrl).searchParams.get("token");
    return t && /^[A-Za-z0-9]{10,100}$/.test(t) ? t : null;
  } catch {
    return null;
  }
}

export type FlowPaymentResult = { url: string; token: string; flowOrder: number };

/** Crea un cobro en Flow y devuelve la URL a la que redirigir al comprador. */
export async function createFlowPayment(opts: {
  commerceOrder: string;
  subject: string;
  amount: number;
  email: string;
  urlConfirmation: string;
  urlReturn: string;
}): Promise<FlowPaymentResult> {
  if (!Number.isInteger(opts.amount) || opts.amount <= 0) throw new Error("Flow: monto inválido");
  const { ok, status, data, error } = await flowCall<{ url: string; token: string; flowOrder: number }>("POST", "/payment/create", {
    commerceOrder: opts.commerceOrder.slice(0, COMMERCE_ORDER_MAX),
    subject: opts.subject.slice(0, 255),
    currency: "CLP",
    amount: String(opts.amount),
    email: opts.email,
    paymentMethod: "9", // todos los medios habilitados en el comercio
    urlConfirmation: opts.urlConfirmation,
    urlReturn: opts.urlReturn,
  });
  if (!ok || !data?.url || !data.token) {
    console.error("[flow] create payment failed", status, error?.code, error?.message);
    throw new Error(`Flow: ${status}${error?.code ? ` (${error.code})` : ""}`);
  }
  return { url: `${data.url}?token=${encodeURIComponent(data.token)}`, token: data.token, flowOrder: data.flowOrder };
}

/** 1 pendiente de pago · 2 pagada · 3 rechazada · 4 anulada. */
export type FlowStatusCode = 1 | 2 | 3 | 4;

export type FlowPaymentStatus = {
  flowOrder: number;
  commerceOrder: string;
  requestDate: string | null;
  status: FlowStatusCode;
  subject: string | null;
  currency: string | null;
  amount: number;
  payer: string | null;
  pending_info: { media: string | null; date: string | null } | null;
  paymentData: { date: string | null; media: string | null; amount: number | null; fee: number | null; balance: number | null } | null;
};

type RawStatus = {
  flowOrder?: number | string;
  commerceOrder?: string;
  requestDate?: string | null;
  status?: number | string;
  subject?: string | null;
  currency?: string | null;
  amount?: number | string;
  payer?: string | null;
  pending_info?: { media?: string | null; date?: string | null } | null;
  paymentData?: { date?: string | null; media?: string | null; amount?: number | string | null; fee?: number | string | null; balance?: number | string | null } | null;
};

const num = (v: number | string | null | undefined): number | null => {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

function normalize(r: RawStatus): FlowPaymentStatus | null {
  const status = num(r.status);
  const flowOrder = num(r.flowOrder);
  const amount = num(r.amount);
  if (status === null || ![1, 2, 3, 4].includes(status) || flowOrder === null || amount === null || !r.commerceOrder) return null;
  return {
    flowOrder,
    commerceOrder: r.commerceOrder,
    requestDate: r.requestDate ?? null,
    status: status as FlowStatusCode,
    subject: r.subject ?? null,
    currency: r.currency ?? null,
    amount,
    payer: r.payer ?? null,
    pending_info: r.pending_info ? { media: r.pending_info.media || null, date: r.pending_info.date || null } : null,
    paymentData: r.paymentData
      ? { date: r.paymentData.date || null, media: r.paymentData.media || null, amount: num(r.paymentData.amount), fee: num(r.paymentData.fee), balance: num(r.paymentData.balance) }
      : null,
  };
}

/** Estado de un cobro por token (fuente de verdad de la confirmación y el retorno). */
export async function getFlowStatus(token: string): Promise<FlowPaymentStatus> {
  const { ok, status, data, error } = await flowCall<RawStatus>("GET", "/payment/getStatus", { token });
  const r = ok && data ? normalize(data) : null;
  if (!r) throw new Error(`Flow getStatus: ${status}${error?.code ? ` (${error.code})` : ""}`);
  return r;
}

/** Estado del último cobro de un commerceOrder; null si Flow no lo conoce. */
export async function getFlowStatusByCommerceId(commerceId: string): Promise<FlowPaymentStatus | null> {
  const { ok, data } = await flowCall<RawStatus>("GET", "/payment/getStatusByCommerceId", { commerceId });
  return ok && data ? normalize(data) : null;
}

/** Cobro pendiente con un medio diferido (p. ej. transferencia en curso). */
export const flowIsProcessing = (p: FlowPaymentStatus) => p.status === 1 && Boolean(p.pending_info?.media);

/** Estado de un cobro por número de Flow (flowOrder). */
export async function getFlowStatusByFlowOrder(flowOrder: string): Promise<FlowPaymentStatus | null> {
  if (!/^\d{1,15}$/.test(flowOrder)) return null;
  const { ok, data } = await flowCall<RawStatus>("GET", "/payment/getStatusByFlowOrder", { flowOrder });
  return ok && data ? normalize(data) : null;
}

/* ------------------------------ Conexión ------------------------------ */

export type FlowEnvironment = "production" | "sandbox";
export const flowEnvironment = (): FlowEnvironment => (/sandbox\./i.test(apiUrl()) ? "sandbox" : "production");

export type FlowHealth =
  | { state: "ok"; checkedAt: string }
  | { state: "bad_credentials"; checkedAt: string; detail: string }
  | { state: "unreachable"; checkedAt: string; detail: string }
  | { state: "not_configured"; checkedAt: string };

/** Claves malas: 108 "Invalid Signature", 109 "Invalid ApiKey" (o un mensaje equivalente). */
const isCredentialError = (e: FlowError | null) => e?.code === 108 || e?.code === 109 || /api ?key|signature|firma/i.test(e?.message ?? "");
/** "Transaction not found": la llamada firmada fue aceptada y no existe el cobro de prueba. */
const NOT_FOUND = 1700;

/**
 * Prueba barata y de solo lectura: consulta un commerceOrder que no existe.
 * Si Flow responde "Transaction not found" las credenciales firmaron bien.
 */
export async function checkFlowConnection(): Promise<FlowHealth> {
  const checkedAt = new Date().toISOString();
  if (!flowConfigured()) return { state: "not_configured", checkedAt };
  const { ok, status, error } = await flowCall<RawStatus>("GET", "/payment/getStatusByCommerceId", { commerceId: "allister-healthcheck-0000" });
  if (ok || error?.code === NOT_FOUND) return { state: "ok", checkedAt };
  if (isCredentialError(error)) return { state: "bad_credentials", checkedAt, detail: `${error?.code ?? ""} ${error?.message ?? ""}`.trim() };
  return { state: "unreachable", checkedAt, detail: status ? `HTTP ${status}${error?.code ? ` (${error.code} ${error.message ?? ""})` : ""}` : "sin respuesta" };
}

/* ------------------------------ Reembolsos ------------------------------ */

/** Estados de un reembolso en Flow. */
export const FLOW_REFUND_STATUSES = ["created", "accepted", "rejected", "refunded", "canceled"] as const;
export type FlowRefundStatusCode = (typeof FLOW_REFUND_STATUSES)[number];

export type FlowRefundStatus = { token: string; flowRefundOrder: string; date: string | null; status: FlowRefundStatusCode; amount: number; fee: number | null };

type RawRefund = { token?: string; flowRefundOrder?: string | number; date?: string | null; status?: string; amount?: string | number; fee?: string | number | null };

export function normalizeRefund(r: RawRefund | null | undefined): FlowRefundStatus | null {
  if (!r?.token || r.flowRefundOrder === undefined || r.flowRefundOrder === null) return null;
  const status = (r.status ?? "").toLowerCase();
  const amount = num(r.amount);
  if (!(FLOW_REFUND_STATUSES as readonly string[]).includes(status) || amount === null) return null;
  return { token: String(r.token), flowRefundOrder: String(r.flowRefundOrder), date: r.date ?? null, status: status as FlowRefundStatusCode, amount, fee: num(r.fee) };
}

export type FlowRefundRequest = {
  /** Id único del reembolso en nuestro sistema (refundCommerceOrder). */
  refundCommerceOrder: string;
  receiverEmail: string;
  amount: number;
  urlCallBack: string;
  /** commerceOrder del cobro original. */
  commerceTrxId?: string;
  /** flowOrder del cobro original. */
  flowTrxId?: string;
};

/**
 * Solicita un reembolso (POST /refund/create). Flow avisa el resultado por POST a
 * urlCallBack con `token`; el estado real siempre se lee con /refund/getStatus.
 */
export async function createFlowRefund(req: FlowRefundRequest): Promise<{ ok: true; refund: FlowRefundStatus } | { ok: false; message: string }> {
  if (!Number.isInteger(req.amount) || req.amount <= 0) return { ok: false, message: "Monto inválido." };
  const params: Params = {
    refundCommerceOrder: req.refundCommerceOrder.slice(0, COMMERCE_ORDER_MAX),
    receiverEmail: req.receiverEmail,
    amount: String(req.amount),
    urlCallBack: req.urlCallBack,
  };
  if (req.commerceTrxId) params.commerceTrxId = req.commerceTrxId;
  if (req.flowTrxId) params.flowTrxId = req.flowTrxId;
  const { ok, status, data, error } = await flowCall<RawRefund>("POST", "/refund/create", params);
  const refund = ok ? normalizeRefund(data) : null;
  if (!refund) {
    console.error("[flow] refund create failed", status, error?.code, error?.message);
    const msg = error?.message;
    return { ok: false, message: msg ? `Flow: ${msg}${error?.code ? ` (${error.code})` : ""}` : `Flow no respondió (${status || "sin conexión"}).` };
  }
  return { ok: true, refund };
}

/** Estado de un reembolso por token. null si Flow no lo conoce o falló la consulta. */
export async function getFlowRefundStatus(token: string): Promise<FlowRefundStatus | null> {
  if (!/^[A-Za-z0-9]{10,100}$/.test(token)) return null;
  const { ok, data } = await flowCall<RawRefund>("GET", "/refund/getStatus", { token });
  return ok ? normalizeRefund(data) : null;
}
