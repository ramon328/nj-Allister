import Link from "next/link";
import s from "./meta.module.css";

/* Piezas de servidor compartidas por /admin/canales/meta y /admin/canales/meta/publicar. */

export type MetaTab = "anuncios" | "instagram" | "publicar";

export function MetaTabs({ current }: { current: MetaTab }) {
  const tabs: Array<[MetaTab, string, string]> = [
    ["anuncios", "Meta Ads", "/admin/canales/meta"],
    ["instagram", "Instagram", "/admin/canales/meta?tab=instagram"],
    ["publicar", "Publicar en Instagram", "/admin/canales/meta/publicar"],
  ];
  return (
    <nav className={s.tabs} aria-label="Secciones de Meta">
      {tabs.map(([key, label, href]) => (
        <Link key={key} href={href} aria-current={key === current ? "page" : undefined}>
          {label}
        </Link>
      ))}
    </nav>
  );
}

export function Kpi({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className={s.kpi}>
      <small>{label}</small>
      <strong>{value}</strong>
      {hint ? <small>{hint}</small> : null}
    </div>
  );
}

export function money(n: number, currency: string | null | undefined): string {
  const cur = currency && /^[A-Z]{3}$/.test(currency) ? currency : "CLP";
  return new Intl.NumberFormat("es-CL", { style: "currency", currency: cur, maximumFractionDigits: cur === "CLP" ? 0 : 2 }).format(n);
}

export const int = (n: number) => new Intl.NumberFormat("es-CL").format(Math.round(n));
export const pct = (n: number) => `${n.toLocaleString("es-CL", { maximumFractionDigits: 2 })}%`;
export const roas = (n: number | null) => (n === null ? "—" : `${n.toLocaleString("es-CL", { maximumFractionDigits: 2 })}x`);

export { s as metaStyles };
