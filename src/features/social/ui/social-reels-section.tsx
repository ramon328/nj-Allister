import type { SocialReelsData } from "@/features/cms/schemas";
import type { Reel } from "../shared";
import { ReelsRail } from "./reels-rail";
import s from "./reels.module.css";

/**
 * Sección de portada "Compra el look de nuestros reels" (CMS: social_reels). Sin reels publicados no se
 * pinta en la tienda; en la vista previa del editor muestra un aviso para que el dueño sepa qué falta.
 */
export function SocialReelsSection({ id, data, reels, preview = false }: { id: string; data: SocialReelsData; reels: Reel[]; preview?: boolean }) {
  if (!reels.length) {
    if (!preview) return null;
    return (
      <section className="section section--tight" id={id} aria-labelledby={`${id}-title`}>
        <div className="container">
          <h2 className="h2" id={`${id}-title`}>{data.title}{data.title_em ? <> <em>{data.title_em}</em></> : null}</h2>
          <p className={s.empty}>Aún no hay reels publicados. Súbelos o sincronízalos en Marketing → Contenido social, vincula el lente y márcalos como visibles.</p>
        </div>
      </section>
    );
  }
  return (
    <section className={`section section--tight ${s.section}`} id={id} aria-labelledby={`${id}-title`} data-testid="social-reels">
      <div className="container">
        <div className={`section__head ${s.head}`}>
          <h2 className="h2" id={`${id}-title`}>{data.title}{data.title_em ? <> <em>{data.title_em}</em></> : null}</h2>
          {data.subtitle ? <p className={s.sub}>{data.subtitle}</p> : null}
        </div>
      </div>
      <ReelsRail reels={reels} />
    </section>
  );
}
