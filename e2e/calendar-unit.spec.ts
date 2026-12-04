import { test, expect } from "@playwright/test";
import type { MetaConfig } from "@/lib/meta/graph";
import { igPublishingQuota } from "@/lib/meta/publish";
import { advancePost, type EnginePost } from "@/features/calendar/engine";
import {
  backoffMinutes,
  checkMedia,
  composeCaption,
  countHashtags,
  detectVideoCodec,
  failureOutcome,
  igLength,
  inferKind,
  monthGrid,
  normalizeHashtags,
  ownsPath,
  padTarget,
  productLink,
  spreadSchedule,
  utcToLocal,
  validateForSchedule,
  weekOf,
  zonedToUtc,
} from "@/features/calendar/shared";
import type { ScheduledPostRow } from "@/lib/supabase/database.types";

/** Calendario: reglas puras y motor de publicación con fetch simulado. Ninguna llamada real a Instagram. */
test.skip(({ isMobile }) => isMobile, "Prueba sin navegador: basta una vez.");

const cfg: MetaConfig = { appId: "1", appSecret: "secreto", version: "v24.0" };

type Call = { url: URL; method: string; body: URLSearchParams | null };
function mockFetch(handler: (c: Call) => { status?: number; json: unknown }): { calls: Call[]; restore: () => void } {
  const original = globalThis.fetch;
  const calls: Call[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    const call: Call = { url, method: init?.method ?? "GET", body: init?.body instanceof URLSearchParams ? init.body : null };
    calls.push(call);
    const r = handler(call);
    return new Response(JSON.stringify(r.json), { status: r.status ?? 200, headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;
  return { calls, restore: () => (globalThis.fetch = original) };
}
const param = (c: Call, k: string) => c.url.searchParams.get(k) ?? c.body?.get(k) ?? null;
const isPublish = (c: Call) => c.method === "POST" && c.url.pathname.endsWith("/media_publish");
const isCreate = (c: Call) => c.method === "POST" && c.url.pathname.endsWith("/media");

test.describe("zona horaria (Chile)", () => {
  test("hora de pared → UTC con horario de invierno y de verano", () => {
    expect(zonedToUtc("2026-07-15", "10:00")?.toISOString()).toBe("2026-07-15T14:00:00.000Z"); // UTC-4
    expect(zonedToUtc("2026-12-15", "10:00")?.toISOString()).toBe("2026-12-15T13:00:00.000Z"); // UTC-3
    expect(zonedToUtc("2026-12-31", "23:30")?.toISOString()).toBe("2027-01-01T02:30:00.000Z");
    expect(zonedToUtc("2026-13-01", "10:00")).toBeNull();
    expect(zonedToUtc("2026-12-01", "25:00")).toBeNull();
  });

  test("ida y vuelta, incluso cerca del cambio de hora", () => {
    for (const [d, t] of [["2026-04-04", "22:30"], ["2026-04-05", "10:00"], ["2026-09-05", "23:00"], ["2026-09-06", "12:00"], ["2027-01-10", "07:05"]]) {
      expect(utcToLocal(zonedToUtc(d, t)!.toISOString())).toEqual({ date: d, time: t });
    }
    // La medianoche del salto de septiembre no existe: cae en una hora válida del mismo día.
    const gap = zonedToUtc("2026-09-06", "00:30");
    expect(gap).not.toBeNull();
    expect(utcToLocal(gap!.toISOString())?.date).toBe("2026-09-06");
  });

  test("grilla del mes, semana y reparto en días", () => {
    const g = monthGrid("2026-12-15");
    expect(g).toHaveLength(42);
    expect(g[0]).toBe("2026-11-30"); // lunes
    expect(g).toContain("2026-12-31");
    expect(weekOf("2026-12-03")).toEqual(["2026-11-30", "2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04", "2026-12-05", "2026-12-06"]);
    expect(spreadSchedule("2026-12-30", "19:00", 3)).toEqual([{ date: "2026-12-30", time: "19:00" }, { date: "2026-12-31", time: "19:00" }, { date: "2027-01-01", time: "19:00" }]);
    expect(spreadSchedule("2026-12-01", "09:00", 2, 7).map((x) => x.date)).toEqual(["2026-12-01", "2026-12-08"]);
  });
});

test.describe("texto y límites de Instagram", () => {
  test("hashtags y largo", () => {
    expect(countHashtags("Hola #sol #lentes_2026", "#Allister")).toBe(3);
    expect(normalizeHashtags("sol, #lentes  lentes-de-sol #ok")).toBe("#sol #lentes #ok");
    expect(composeCaption(" Texto ", "#a #b")).toBe("Texto\n\n#a #b");
    expect(composeCaption("", "#a")).toBe("#a");
    expect(igLength("😎👓")).toBe(2);
  });

  test("validación antes de programar", () => {
    const img = [{ path: "x", type: "image" as const, width: 1080, height: 1350 }];
    const future = new Date(Date.now() + 3_600_000);
    expect(validateForSchedule({ kind: "feed", media: img, caption: "ok", hashtags: "", scheduledAt: future }).errors).toEqual([]);
    expect(validateForSchedule({ kind: "feed", media: img, caption: "x".repeat(2199), hashtags: "#a", scheduledAt: future }).errors.join()).toContain("2200");
    const tags = Array.from({ length: 31 }, (_, i) => `#t${i}`).join(" ");
    expect(validateForSchedule({ kind: "feed", media: img, caption: "", hashtags: tags, scheduledAt: future }).errors.join()).toContain("31 hashtags");
    expect(validateForSchedule({ kind: "feed", media: img, caption: "", hashtags: "", scheduledAt: new Date(Date.now() - 3_600_000) }).errors.join()).toContain("ya pasó");
    expect(validateForSchedule({ kind: "feed", media: img, caption: "", hashtags: "", scheduledAt: null }).errors.join()).toContain("fecha");
    expect(validateForSchedule({ kind: "story", media: img, caption: "hola", hashtags: "", scheduledAt: future }).warnings.join()).toContain("no llevan texto");
  });

  test("enlace de producto con UTM", () => {
    const u = new URL(productLink("https://allister-eyewear.com/", "aviador-negro"));
    expect(u.pathname).toBe("/lentes/aviador-negro");
    expect(u.searchParams.get("utm_source")).toBe("instagram");
    expect(u.searchParams.get("utm_medium")).toBe("organic");
    expect(u.searchParams.get("utm_campaign")).toBe("calendario");
  });
});

test.describe("archivos y proporciones", () => {
  test("ajuste con bordes", () => {
    expect(padTarget("feed", 1080, 1350)).toBeNull();
    expect(padTarget("feed", 1080, 1080)).toBeNull();
    expect(padTarget("feed", 1080, 1920)).toEqual({ width: 1080, height: 1350 });
    expect(padTarget("feed", 3000, 1000)).toEqual({ width: 1440, height: 754 });
    expect(padTarget("story", 1080, 1920)).toBeNull();
    expect(padTarget("story", 1000, 1000)).toEqual({ width: 1080, height: 1920 });
    // Carrusel: las demás toman la proporción de la primera (1:1).
    expect(padTarget("carousel", 1080, 1350, 1)).toEqual({ width: 1440, height: 1440 });
    expect(padTarget("carousel", 1000, 1000, 1)).toBeNull();
  });

  test("reglas por tipo", () => {
    const v = (o: Partial<{ width: number; height: number; duration: number; codec: string }> = {}) => ({ path: "v", type: "video" as const, width: 1080, height: 1920, duration: 20, codec: "h264", ...o });
    const i = { path: "i", type: "image" as const, width: 1080, height: 1350 };
    expect(inferKind([v()])).toBe("reel");
    expect(inferKind([i])).toBe("feed");
    expect(inferKind([i, i])).toBe("carousel");
    expect(checkMedia("reel", [v()]).errors).toEqual([]);
    expect(checkMedia("reel", [v({ codec: "vp9" })]).errors.join()).toContain("H.264");
    expect(checkMedia("reel", [v({ duration: 2 })]).errors.join()).toContain("3 segundos");
    expect(checkMedia("reel", [v({ width: 1920, height: 1080 })]).warnings.join()).toContain("9:16");
    expect(checkMedia("feed", [v()]).errors.join()).toContain("Reel");
    expect(checkMedia("carousel", [i]).errors.join()).toContain("entre 2 y 10");
    expect(checkMedia("story", [v({ duration: 90 })]).errors.join()).toContain("60 segundos");
    expect(checkMedia("feed", [{ ...i, width: 1080, height: 1920 }]).warnings.join()).toContain("bordes blancos");
  });

  test("códec del video y rutas propias", () => {
    const enc = (s: string) => new TextEncoder().encode(s);
    expect(detectVideoCodec(enc("....ftypisom....stsd....avc1...."))).toBe("h264");
    expect(detectVideoCodec(enc("....hvc1...."))).toBe("hevc");
    expect(detectVideoCodec(enc("....vp09...."))).toBe("vp9");
    expect(detectVideoCodec(enc("nada"))).toBeNull();
    const id = "6f1c7e1a-2b1c-4d7e-9a1b-1c2d3e4f5a6b";
    expect(ownsPath(id, `scheduled/${id}/m-1234abcd.jpg`)).toBe(true);
    expect(ownsPath(id, `scheduled/${id}/../x.jpg`)).toBe(false);
    expect(ownsPath(id, `scheduled/otro/m.jpg`)).toBe(false);
    expect(ownsPath(id, `scheduled/${id}/a/b.jpg`)).toBe(false);
  });

  test("reintentos con espera creciente y tope de 3", () => {
    expect(backoffMinutes(1)).toBe(5);
    expect(backoffMinutes(2)).toBe(15);
    expect(backoffMinutes(3)).toBeNull();
    const now = new Date("2026-12-02T12:00:00Z");
    expect(failureOutcome(1, now)).toEqual({ status: "scheduled", next_attempt_at: "2026-12-02T12:05:00.000Z" });
    expect(failureOutcome(3, now)).toEqual({ status: "failed", next_attempt_at: null });
  });
});

/* ------------------------------ motor ------------------------------ */

const NOW = new Date("2026-12-02T15:00:00Z");
function basePost(o: Partial<EnginePost> = {}): EnginePost {
  return { id: "p1", kind: "feed", media: [{ path: "scheduled/p1/a.jpg", type: "image", width: 1080, height: 1350 }], caption: "Hola", hashtags: "#allister", attempts: 1, container_id: null, publish_requested_at: null, published_media_id: null, scheduled_at: "2026-12-02T14:58:00Z", permalink: null, ...o };
}
function harness(post: EnginePost, opts: { budgetMs?: number } = {}) {
  const saves: Array<Partial<ScheduledPostRow>> = [];
  let clock = NOW.getTime();
  return {
    saves,
    state: () => Object.assign({}, ...saves) as Partial<ScheduledPostRow>,
    run: () =>
      advancePost(post, {
        cfg,
        token: "tok",
        igUserId: "17841",
        prepareItems: async (p) => p.media.map((m) => ({ url: `https://cdn.test/${m.path}`, type: m.type })),
        save: async (patch) => {
          saves.push(patch);
        },
        budgetMs: opts.budgetMs ?? 60_000,
        now: () => new Date(clock),
        sleep: async (ms) => {
          clock += ms;
        },
      }),
  };
}

test.describe("motor de publicación (fetch simulado)", () => {
  test("post de feed: contenedor → FINISHED → publica una sola vez", async () => {
    const m = mockFetch((c) => {
      if (isCreate(c)) return { json: { id: "C1" } };
      if (c.url.pathname.endsWith("/C1")) return { json: { status_code: "FINISHED" } };
      if (isPublish(c)) return { json: { id: "M1" } };
      if (c.url.pathname.endsWith("/M1")) return { json: { permalink: "https://www.instagram.com/p/abc/" } };
      return { status: 404, json: { error: { message: "?" } } };
    });
    try {
      const h = harness(basePost());
      const r = await h.run();
      expect(r).toEqual({ outcome: "published", mediaId: "M1", permalink: "https://www.instagram.com/p/abc/", recovered: false });
      expect(m.calls.filter(isPublish)).toHaveLength(1);
      expect(param(m.calls.find(isCreate)!, "caption")).toBe("Hola\n\n#allister");
      expect(param(m.calls.find(isCreate)!, "image_url")).toContain("https://cdn.test/");
      // El contenedor se guarda ANTES de publicar y el id del post inmediatamente después.
      const iContainer = h.saves.findIndex((s) => s.container_id === "C1");
      const iPublished = h.saves.findIndex((s) => s.published_media_id === "M1");
      expect(iContainer).toBeGreaterThanOrEqual(0);
      expect(iPublished).toBeGreaterThan(iContainer);
      expect(h.state()).toMatchObject({ status: "published", published_media_id: "M1", permalink: "https://www.instagram.com/p/abc/" });
    } finally {
      m.restore();
    }
  });

  test("ya tiene published_media_id: no llama a Instagram", async () => {
    const m = mockFetch(() => ({ json: {} }));
    try {
      const h = harness(basePost({ published_media_id: "M9" }));
      expect((await h.run()).outcome).toBe("published");
      expect(m.calls).toHaveLength(0);
    } finally {
      m.restore();
    }
  });

  test("reintento con contenedor ya PUBLISHED: no vuelve a publicar y recupera el id", async () => {
    const m = mockFetch((c) => {
      if (c.url.pathname.endsWith("/C7")) return { json: { status_code: "PUBLISHED" } };
      if (c.method === "GET" && c.url.pathname.endsWith("/17841/media")) return { json: { data: [{ id: "M7", permalink: "https://www.instagram.com/p/m7/", timestamp: "2026-12-02T14:59:30+0000", caption: "Hola\n\n#allister" }] } };
      return { status: 500, json: { error: { message: "no debería llamarse" } } };
    });
    try {
      const h = harness(basePost({ container_id: "C7", publish_requested_at: "2026-12-02T14:59:00Z" }));
      const r = await h.run();
      expect(r).toMatchObject({ outcome: "published", mediaId: "M7", recovered: true });
      expect(m.calls.filter(isPublish)).toHaveLength(0);
      expect(m.calls.filter(isCreate)).toHaveLength(0);
    } finally {
      m.restore();
    }
  });

  test("contenedor FINISHED de un intento anterior: lo reutiliza (no crea otro)", async () => {
    const m = mockFetch((c) => {
      if (c.url.pathname.endsWith("/C2")) return { json: { status_code: "FINISHED" } };
      if (isPublish(c)) return { json: { id: "M2" } };
      return { json: { permalink: "https://www.instagram.com/p/m2/" } };
    });
    try {
      const r = await harness(basePost({ container_id: "C2" })).run();
      expect(r.outcome).toBe("published");
      expect(m.calls.filter(isCreate)).toHaveLength(0);
      expect(param(m.calls.find(isPublish)!, "creation_id")).toBe("C2");
    } finally {
      m.restore();
    }
  });

  test("reel: REELS + video_url, espera IN_PROGRESS hasta FINISHED y publica", async () => {
    let polls = 0;
    const m = mockFetch((c) => {
      if (isCreate(c)) return { json: { id: "R1" } };
      if (c.url.pathname.endsWith("/R1")) return { json: { status_code: ++polls < 3 ? "IN_PROGRESS" : "FINISHED" } };
      if (isPublish(c)) return { json: { id: "MR" } };
      return { json: { permalink: "https://www.instagram.com/reel/x/" } };
    });
    try {
      const post = basePost({ kind: "reel", media: [{ path: "scheduled/p1/v.mp4", type: "video", width: 1080, height: 1920, duration: 12, codec: "h264" }] });
      const r = await harness(post).run();
      expect(r.outcome).toBe("published");
      const create = m.calls.find(isCreate)!;
      expect(param(create, "media_type")).toBe("REELS");
      expect(param(create, "video_url")).toContain("v.mp4");
      expect(param(create, "share_to_feed")).toBe("true");
      expect(polls).toBe(3);
      expect(m.calls.filter(isPublish)).toHaveLength(1);
    } finally {
      m.restore();
    }
  });

  test("reel que sigue procesando al acabarse el tiempo: queda pendiente con su contenedor", async () => {
    const m = mockFetch((c) => {
      if (isCreate(c)) return { json: { id: "R2" } };
      if (c.url.pathname.endsWith("/R2")) return { json: { status_code: "IN_PROGRESS" } };
      return { status: 500, json: { error: { message: "no" } } };
    });
    try {
      const h = harness(basePost({ kind: "reel", media: [{ path: "v.mp4", type: "video", width: 1080, height: 1920 }] }), { budgetMs: 12_000 });
      expect((await h.run()).outcome).toBe("pending");
      expect(h.state()).toMatchObject({ container_id: "R2", status: "publishing", claimed_at: null });
      expect(m.calls.filter(isPublish)).toHaveLength(0);
    } finally {
      m.restore();
    }
  });

  test("historia: STORIES sin texto; carrusel: hijos + CAROUSEL", async () => {
    const m = mockFetch((c) => {
      if (isCreate(c)) return { json: { id: `K${m.calls.filter(isCreate).length}` } };
      if (isPublish(c)) return { json: { id: "MS" } };
      return { json: { status_code: "FINISHED" } };
    });
    try {
      await harness(basePost({ kind: "story" })).run();
      const story = m.calls.find(isCreate)!;
      expect(param(story, "media_type")).toBe("STORIES");
      expect(param(story, "caption")).toBeNull();
      m.calls.length = 0;
      const img = { path: "a.jpg", type: "image" as const, width: 1080, height: 1080 };
      await harness(basePost({ kind: "carousel", media: [img, img, { path: "v.mp4", type: "video", width: 1080, height: 1080, duration: 10 }] })).run();
      const creates = m.calls.filter(isCreate);
      expect(creates).toHaveLength(4);
      expect(param(creates[2], "media_type")).toBe("VIDEO");
      expect(param(creates[0], "is_carousel_item")).toBe("true");
      expect(param(creates[3], "media_type")).toBe("CAROUSEL");
      expect(param(creates[3], "children")).toBe("K1,K2,K3");
    } finally {
      m.restore();
    }
  });

  test("error: reintenta con espera; al tercer intento queda Falló", async () => {
    const m = mockFetch(() => ({ status: 400, json: { error: { message: "Invalid image", code: 9004 } } }));
    try {
      const h1 = harness(basePost({ attempts: 1 }));
      expect((await h1.run()).outcome).toBe("retry");
      expect(h1.state()).toMatchObject({ status: "scheduled", next_attempt_at: "2026-12-02T15:05:00.000Z", last_error: "Invalid image" });
      const h3 = harness(basePost({ attempts: 3 }));
      expect((await h3.run()).outcome).toBe("failed");
      expect(h3.state()).toMatchObject({ status: "failed" });
    } finally {
      m.restore();
    }
  });

  test("atrasado más de 24 h: no publica de sorpresa", async () => {
    const m = mockFetch(() => ({ json: {} }));
    try {
      const h = harness(basePost({ scheduled_at: "2026-11-30T10:00:00Z" }));
      expect((await h.run()).outcome).toBe("failed");
      expect(m.calls).toHaveLength(0);
      expect(h.state().last_error).toContain("24 horas");
    } finally {
      m.restore();
    }
  });

  test("cuota de publicación (100 en 24 h)", async () => {
    const m = mockFetch(() => ({ json: { data: [{ quota_usage: 7, config: { quota_total: 100, quota_duration: 86400 } }] } }));
    try {
      expect(await igPublishingQuota(cfg, "tok", "17841")).toEqual({ used: 7, total: 100 });
      expect(m.calls[0].url.pathname).toBe("/v24.0/17841/content_publishing_limit");
    } finally {
      m.restore();
    }
  });
});
