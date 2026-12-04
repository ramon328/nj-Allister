import "server-only";
import { getSessionProfile, isStaff, type SessionProfile } from "@/lib/auth/session";
import { createAdminClient } from "@/lib/supabase/admin";

type GuardResult = { ok: true; me: SessionProfile } | { ok: false; response: Response };

const json = (status: number, error: string) => Response.json({ error }, { status, headers: { "Cache-Control": "no-store" } });

/**
 * Guardia de las rutas /api/admin/asistente/*: sesión verificada contra Auth y perfil admin/superadmin
 * activo, leído en el servidor en cada request. Además exige mismo origen (defensa CSRF).
 */
export async function guardAdminApi(request: Request): Promise<GuardResult> {
  const origin = request.headers.get("origin");
  if (origin) {
    let sameOrigin = false;
    try {
      sameOrigin = new URL(origin).host === new URL(request.url).host || new URL(origin).host === request.headers.get("host");
    } catch {
      sameOrigin = false;
    }
    if (!sameOrigin) return { ok: false, response: json(403, "forbidden") };
  }
  const me = await getSessionProfile();
  if (!me) return { ok: false, response: json(401, "unauthorized") };
  if (!isStaff(me)) return { ok: false, response: json(403, "forbidden") };
  return { ok: true, me };
}

/** Límite por usuario con el mismo rpc rate_allow del resto del sitio. */
export async function rateAllow(key: string, max: number, windowMin: number, maxDay: number): Promise<boolean> {
  const { data } = await createAdminClient().rpc("rate_allow", { p_key: key, p_max: max, p_window_min: windowMin, p_max_day: maxDay });
  return data === true;
}

export const tooMany = (message: string) => Response.json({ error: message }, { status: 429, headers: { "Cache-Control": "no-store" } });
