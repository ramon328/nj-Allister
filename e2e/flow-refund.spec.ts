import crypto from "node:crypto";
import { test, expect } from "@playwright/test";
import { refundCommerceOrder, refundableAmount, validateRefundAmount } from "@/features/payments/refunds";

/**
 * Pruebas unitarias (sin navegador ni red): API de reembolsos de Flow con fetch simulado
 * y reglas de montos. Nunca llaman a Flow de verdad.
 */

// flow.ts importa "server-only", que lanza fuera de React Server Components: se neutraliza aquí.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const Module = require("node:module") as { _resolveFilename: (req: string, ...rest: unknown[]) => string };
const serverOnly = Module._resolveFilename("server-only", module);
require.cache[serverOnly] = { id: serverOnly, filename: serverOnly, loaded: true, exports: {} } as NodeJS.Module;

type Flow = typeof import("@/lib/payments/flow");
const loadFlow = async (): Promise<Flow> => (await import("@/lib/payments/flow")) as Flow;

const KEY = "TEST-API-KEY";
const SECRET = "test-secret";
type Call = { url: string; method: string; body: string };

function mockFetch(responses: Array<{ status: number; json: unknown }>): Call[] {
  const calls: Call[] = [];
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(input), method: init?.method ?? "GET", body: init?.body ? String(init.body) : "" });
    const r = responses.shift() ?? { status: 500, json: null };
    return new Response(JSON.stringify(r.json), { status: r.status, headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;
  return calls;
}

function expectSigned(params: URLSearchParams) {
  const all = Object.fromEntries([...params].filter(([k]) => k !== "s"));
  const toSign = Object.keys(all).sort().map((k) => `${k}${all[k]}`).join("");
  expect(params.get("s")).toBe(crypto.createHmac("sha256", SECRET).update(toSign).digest("hex"));
}

test.describe("Flow · reembolsos (fetch simulado)", () => {
  const realFetch = globalThis.fetch;
  test.beforeEach(() => {
    process.env.FLOW_API_KEY = KEY;
    process.env.FLOW_SECRET_KEY = SECRET;
    process.env.FLOW_API_URL = "https://sandbox.flow.cl/api";
  });
  test.afterEach(() => {
    globalThis.fetch = realFetch;
  });

  test("refund/create: POST firmado con los parámetros de la API", async () => {
    const { createFlowRefund } = await loadFlow();
    const calls = mockFetch([{ status: 200, json: { token: "TOKENabcdef123456", flowRefundOrder: "8765", date: "2026-12-01 10:00:00", status: "created", amount: "5000", fee: "0" } }]);
    const r = await createFlowRefund({ refundCommerceOrder: "R12-abc", receiverEmail: "cliente@correo.cl", amount: 5000, urlCallBack: "https://tienda.cl/api/webhooks/flow-refund", commerceTrxId: "uuid-del-pedido", flowTrxId: "190793600" });
    expect(r).toEqual({ ok: true, refund: { token: "TOKENabcdef123456", flowRefundOrder: "8765", date: "2026-12-01 10:00:00", status: "created", amount: 5000, fee: 0 } });
    expect(calls).toHaveLength(1);
    expect(calls[0].method).toBe("POST");
    expect(calls[0].url).toBe("https://sandbox.flow.cl/api/refund/create");
    const p = new URLSearchParams(calls[0].body);
    expect(Object.fromEntries(p)).toMatchObject({ apiKey: KEY, refundCommerceOrder: "R12-abc", receiverEmail: "cliente@correo.cl", amount: "5000", urlCallBack: "https://tienda.cl/api/webhooks/flow-refund", commerceTrxId: "uuid-del-pedido", flowTrxId: "190793600" });
    expectSigned(p);
  });

  test("refund/create: error de Flow → mensaje legible, sin excepción", async () => {
    const { createFlowRefund } = await loadFlow();
    mockFetch([{ status: 400, json: { code: 1605, message: "Refund amount exceeds payment" } }]);
    const r = await createFlowRefund({ refundCommerceOrder: "R12-abc", receiverEmail: "c@c.cl", amount: 5000, urlCallBack: "https://x.cl/cb" });
    expect(r).toEqual({ ok: false, message: "Flow: Refund amount exceeds payment (1605)" });
  });

  test("refund/create: monto inválido no llama a Flow", async () => {
    const { createFlowRefund } = await loadFlow();
    const calls = mockFetch([]);
    expect((await createFlowRefund({ refundCommerceOrder: "R1-a", receiverEmail: "c@c.cl", amount: 0, urlCallBack: "https://x.cl" })).ok).toBe(false);
    expect((await createFlowRefund({ refundCommerceOrder: "R1-a", receiverEmail: "c@c.cl", amount: 10.5, urlCallBack: "https://x.cl" })).ok).toBe(false);
    expect(calls).toHaveLength(0);
  });

  test("refund/getStatus: GET firmado; estados desconocidos o tokens raros → null", async () => {
    const { getFlowRefundStatus } = await loadFlow();
    const calls = mockFetch([
      { status: 200, json: { token: "TOKENabcdef123456", flowRefundOrder: 8765, date: null, status: "refunded", amount: 5000, fee: 150 } },
      { status: 200, json: { token: "TOKENabcdef123456", flowRefundOrder: 8765, status: "weird", amount: 5000 } },
    ]);
    expect(await getFlowRefundStatus("TOKENabcdef123456")).toEqual({ token: "TOKENabcdef123456", flowRefundOrder: "8765", date: null, status: "refunded", amount: 5000, fee: 150 });
    const u = new URL(calls[0].url);
    expect(u.pathname).toBe("/api/refund/getStatus");
    expectSigned(u.searchParams);
    expect(await getFlowRefundStatus("TOKENabcdef123456")).toBeNull();
    expect(await getFlowRefundStatus("../../etc")).toBeNull();
    expect(calls).toHaveLength(2);
  });

  test("prueba de conexión: 'Transaction not found' = credenciales OK; apiKey/firma = malas", async () => {
    const { checkFlowConnection, flowEnvironment } = await loadFlow();
    expect(flowEnvironment()).toBe("sandbox");
    mockFetch([{ status: 400, json: { code: 1700, message: "Transaction not found" } }]);
    expect((await checkFlowConnection()).state).toBe("ok");
    mockFetch([{ status: 400, json: { code: 109, message: "Invalid ApiKey" } }]);
    expect(await checkFlowConnection()).toMatchObject({ state: "bad_credentials", detail: "109 Invalid ApiKey" });
    mockFetch([{ status: 400, json: { code: 108, message: "Invalid Signature" } }]);
    expect((await checkFlowConnection()).state).toBe("bad_credentials");
    mockFetch([{ status: 503, json: null }]);
    expect((await checkFlowConnection()).state).toBe("unreachable");
    delete process.env.FLOW_SECRET_KEY;
    expect((await checkFlowConnection()).state).toBe("not_configured");
  });
});

test.describe("Reglas de monto de reembolso", () => {
  test("no se puede devolver más de lo pagado menos lo ya comprometido", () => {
    expect(refundableAmount(10_000, [])).toBe(10_000);
    expect(refundableAmount(10_000, [{ status: "refunded", amount_clp: 4_000 }, { status: "rejected", amount_clp: 9_000 }, { status: "error", amount_clp: 9_000 }])).toBe(6_000);
    expect(refundableAmount(null, [])).toBe(0);
    expect(validateRefundAmount(6_000, 10_000, [{ status: "refunded", amount_clp: 4_000 }])).toEqual({ ok: true });
    expect(validateRefundAmount(6_001, 10_000, [{ status: "refunded", amount_clp: 4_000 }]).ok).toBe(false);
    expect(validateRefundAmount(0, 10_000, []).ok).toBe(false);
    expect(validateRefundAmount(1.5, 10_000, []).ok).toBe(false);
  });

  test("con un reembolso en curso no se puede pedir otro", () => {
    const r = validateRefundAmount(1_000, 10_000, [{ status: "created", amount_clp: 2_000 }]);
    expect(r).toEqual({ ok: false, message: "Ya hay un reembolso en curso para este pedido. Espera a que Flow lo resuelva." });
  });

  test("refundCommerceOrder es único y cabe en 45 caracteres", () => {
    const a = refundCommerceOrder(123456789, 1_800_000_000_000);
    expect(a).toMatch(/^R123456789-[0-9a-z]+$/);
    expect(a.length).toBeLessThanOrEqual(45);
    expect(refundCommerceOrder(1, 1)).not.toBe(refundCommerceOrder(1, 2));
  });
});
