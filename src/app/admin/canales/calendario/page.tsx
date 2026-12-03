import { Banner } from "@/components/ui";
import { requireAdmin } from "@/lib/auth/session";
import { PageHeader } from "@/features/admin/ui/page";
import { calendarPublishStatus, listCalendarPosts } from "@/features/calendar/server";
import { addDays, isDateStr, monthGrid, utcRange, weekOf, zonedParts } from "@/features/calendar/shared";
import { CalendarApp, type CalView } from "@/features/calendar/ui/calendar";

export const metadata = { title: "Calendario · Marketing · Admin" };
// "Publicar ahora" espera a que Instagram procese el archivo (los videos tardan).
export const maxDuration = 300;

type SP = Record<string, string | string[] | undefined>;
const str = (v: string | string[] | undefined) => (typeof v === "string" ? v : undefined);
const VIEWS: Record<string, CalView> = { mes: "month", semana: "week", lista: "list" };

/** Marketing → Calendario: planificar posts de Instagram y que se publiquen solos. */
export default async function CalendarPage({ searchParams }: { searchParams: Promise<SP> }) {
  await requireAdmin();
  const sp = await searchParams;
  const today = zonedParts(new Date()).date;
  const view: CalView = VIEWS[str(sp.vista) ?? ""] ?? "month";
  const fecha = str(sp.fecha);
  const anchor = fecha && isDateStr(fecha) ? fecha : today;
  const days = view === "month" ? monthGrid(anchor) : view === "week" ? weekOf(anchor) : Array.from({ length: 60 }, (_, i) => addDays(anchor, i - 7));
  const range = utcRange(days[0], addDays(days[days.length - 1], 1));

  const [data, status] = await Promise.all([
    listCalendarPosts(range).catch((e: unknown) => {
      console.error("[calendario] panel", e instanceof Error ? e.message : e);
      return null;
    }),
    calendarPublishStatus(),
  ]);

  return (
    <div className="stack">
      <PageHeader
        title="Calendario"
        back={{ href: "/admin/canales", label: "Crecimiento" }}
        subtitle="Planifica los posts de Instagram: sube las fotos o el video, escribe el texto y elige el día. A la hora programada se publican solos."
      />
      {data ? (
        <CalendarApp view={view} anchor={anchor} today={today} days={days} posts={data.posts} undated={data.undated} status={status} />
      ) : (
        <Banner tone="error">No se pudo cargar el calendario. Recarga la página en un momento.</Banner>
      )}
    </div>
  );
}
