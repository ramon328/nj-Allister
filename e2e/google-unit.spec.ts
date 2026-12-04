import { test, expect } from "@playwright/test";
import {
  createFeedDataSource,
  feedDataSourceBody,
  fetchDataSourceNow,
  isMerchantAuthError,
  latestFileUpload,
  listDataSources,
  listMerchantAccounts,
  MerchantError,
  productStatusCounts,
  registerGcp,
  toMerchantError,
} from "@/lib/google/merchant";

/** Google Merchant API: lógica pura con fetch simulado. Ninguna llamada real. */
test.skip(({ isMobile }) => isMobile, "Prueba sin navegador: basta una vez.");

type Call = { url: URL; method: string; body: unknown; auth: string | null };
type Handler = (c: Call) => { status?: number; json: unknown };

function mockFetch(handler: Handler): { calls: Call[]; restore: () => void } {
  const original = globalThis.fetch;
  const calls: Call[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    const headers = new Headers(init?.headers);
    const call: Call = { url, method: init?.method ?? "GET", body: typeof init?.body === "string" ? JSON.parse(init.body) : null, auth: headers.get("authorization") };
    calls.push(call);
    const r = handler(call);
    return new Response(JSON.stringify(r.json), { status: r.status ?? 200, headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;
  return { calls, restore: () => (globalThis.fetch = original) };
}

test.describe("errores", () => {
  test("proyecto sin registrar no se confunde con token vencido", () => {
    const e = toMerchantError(401, { error: { code: 401, status: "UNAUTHENTICATED", message: "GCP project with id x and number 1 is not registered with the merchant account" } });
    expect(e.code).toBe("not_registered");
    expect(isMerchantAuthError(e)).toBe(false);
    expect(isMerchantAuthError(toMerchantError(401, { error: { message: "Request had invalid authentication credentials." } }))).toBe(true);
  });

  test("API deshabilitada, permisos, límite", () => {
    expect(toMerchantError(403, { error: { message: "Merchant API has not been used in project 1 before or it is disabled.", details: [{ reason: "SERVICE_DISABLED" }] } }).code).toBe("api_disabled");
    expect(toMerchantError(403, { error: { message: "The caller does not have permission" } }).code).toBe("permission");
    expect(toMerchantError(429, null).code).toBe("rate_limit");
    expect(toMerchantError(404, null).code).toBe("not_found");
  });
});

test.describe("Merchant API (simulado)", () => {
  test("lista cuentas con paginación y token Bearer", async () => {
    const m = mockFetch((c) =>
      c.url.searchParams.get("pageToken")
        ? { json: { accounts: [{ name: "accounts/222", accountName: "Prueba", testAccount: true }] } }
        : { json: { accounts: [{ name: "accounts/111", accountId: "111", accountName: "Allister" }, { name: "basura" }], nextPageToken: "p2" } },
    );
    try {
      expect(await listMerchantAccounts("TOK")).toEqual([
        { id: "111", name: "Allister", test: false },
        { id: "222", name: "Prueba", test: true },
      ]);
      expect(m.calls[0].url.href).toContain("https://merchantapi.googleapis.com/accounts/v1/accounts");
      expect(m.calls[0].auth).toBe("Bearer TOK");
      // El token nunca va en la URL.
      expect(m.calls.every((c) => !c.url.href.includes("TOK"))).toBe(true);
    } finally {
      m.restore();
    }
  });

  test("registrar el proyecto", async () => {
    const m = mockFetch(() => ({ json: { name: "accounts/111/developerRegistration", gcpIds: ["1"] } }));
    try {
      await registerGcp("T", "111", "dev@tienda.cl");
      expect(m.calls[0].method).toBe("POST");
      expect(m.calls[0].url.pathname).toBe("/accounts/v1/accounts/111/developerRegistration:registerGcp");
      expect(m.calls[0].body).toEqual({ developerEmail: "dev@tienda.cl" });
    } finally {
      m.restore();
    }
  });

  test("fuente de datos del feed: Chile, español, diaria", async () => {
    const body = feedDataSourceBody("https://allister-eyewear.com/feeds/google.xml");
    expect(body.primaryProductDataSource).toEqual({ contentLanguage: "es", feedLabel: "CL", countries: ["CL"] });
    expect(body.fileInput.fetchSettings).toMatchObject({ enabled: true, frequency: "FREQUENCY_DAILY", timeZone: "America/Santiago", fetchUri: "https://allister-eyewear.com/feeds/google.xml" });

    const m = mockFetch((c) =>
      c.method === "POST"
        ? { json: { name: "accounts/111/dataSources/999", dataSourceId: "999", displayName: body.displayName, primaryProductDataSource: { feedLabel: "CL" }, fileInput: { fetchSettings: { fetchUri: "https://allister-eyewear.com/feeds/google.xml", frequency: "FREQUENCY_DAILY" } } } }
        : { json: { dataSources: [{ name: "accounts/111/dataSources/5", displayName: "Vieja", supplementalProductDataSource: {} }] } },
    );
    try {
      const ds = await createFeedDataSource("T", "111", "https://allister-eyewear.com/feeds/google.xml");
      expect(ds).toMatchObject({ id: "999", primary: true, fetchUri: "https://allister-eyewear.com/feeds/google.xml" });
      expect(m.calls[0].url.pathname).toBe("/datasources/v1/accounts/111/dataSources");
      expect(await listDataSources("T", "111")).toEqual([{ id: "5", name: "Vieja", fetchUri: null, primary: false, feedLabel: null, frequency: null }]);
      await expect(createFeedDataSource("T", "111", "http://localhost:3005/feeds/google.xml")).rejects.toBeInstanceOf(MerchantError);
    } finally {
      m.restore();
    }
  });

  test("descargar ahora y última descarga", async () => {
    const m = mockFetch((c) =>
      c.method === "POST" ? { json: {} } : { json: { processingState: "SUCCEEDED", uploadTime: "2026-12-04T06:00:00Z", itemsTotal: "120", itemsCreated: "3", itemsUpdated: "117", issues: [{ title: "Falta GTIN", severity: "WARNING", count: "4" }] } },
    );
    try {
      await fetchDataSourceNow("T", "111", "999");
      expect(m.calls[0].url.pathname).toBe("/datasources/v1/accounts/111/dataSources/999:fetch");
      const up = await latestFileUpload("T", "111", "999");
      expect(m.calls[1].url.pathname).toBe("/datasources/v1/accounts/111/dataSources/999/fileUploads/latest");
      expect(up).toMatchObject({ state: "SUCCEEDED", itemsTotal: 120, itemsCreated: 3, itemsUpdated: 117 });
      expect(up.issues[0]).toEqual({ title: "Falta GTIN", description: "", severity: "WARNING", count: 4 });
    } finally {
      m.restore();
    }
  });

  test("conteos de productos: prefiere SHOPPING_ADS, ordena problemas", async () => {
    const m = mockFetch(() => ({
      json: {
        aggregateProductStatuses: [
          { reportingContext: "FREE_LISTINGS", country: "CL", stats: { activeCount: "100" } },
          {
            reportingContext: "SHOPPING_ADS",
            country: "CL",
            stats: { activeCount: "90", pendingCount: "5", disapprovedCount: "7", expiringCount: "1" },
            itemLevelIssues: [
              { description: "Imagen muy pequeña", severity: "DEMOTED", productCount: "2" },
              { description: "Precio no coincide", severity: "DISAPPROVED", productCount: "7", documentationUri: "https://support.google.com/x" },
            ],
          },
        ],
      },
    }));
    try {
      const r = await productStatusCounts("T", "111");
      expect(r).toMatchObject({ active: 90, pending: 5, disapproved: 7, expiring: 1 });
      expect(r.issues.map((i) => i.description)).toEqual(["Precio no coincide", "Imagen muy pequeña"]);
      expect(m.calls[0].url.pathname).toBe("/issueresolution/v1/accounts/111/aggregateProductStatuses");
      expect(m.calls[0].url.searchParams.get("filter")).toBe('country = "CL"');
    } finally {
      m.restore();
    }
  });
});
