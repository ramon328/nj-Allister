import { SiteImg } from "./site-img";
import type { ProseData } from "@/features/cms/schemas";
import { fill, richBlocks, type TokenVars } from "@/features/cms/tokens";

/* ------------------------------------------------------------------------
   Página de texto (Nosotros, Envíos, Términos, Privacidad…): antetítulo, título,
   texto con subtítulos/listas y foto opcional al costado. La primera de la página
   lleva el <h1> y el espacio bajo la barra superior.
   ------------------------------------------------------------------------ */
export function ProseSection({ id, data, vars, lead }: { id: string; data: ProseData; vars: TokenVars; lead: boolean }) {
  const Heading = lead ? "h1" : "h2";
  const head = (
    <>
      {data.eyebrow ? <p className="eyebrow" data-reveal><span className="eyebrow__dot" />{fill(data.eyebrow, vars)}</p> : null}
      <Heading className="h2" id={`${id}-title`} data-split>
        {data.title}
        {data.title_em ? <> <em>{data.title_em}</em></> : null}
      </Heading>
    </>
  );
  return (
    <section className={`section ${lead ? "section--top" : "section--tight"} prose-section`} aria-labelledby={`${id}-title`}>
      {data.image.src ? (
        <div className="container prose-grid">
          <div>
            {head}
            <div className="prose" data-reveal-group>{richBlocks(data.body, vars)}</div>
          </div>
          <figure className="prose-img" data-reveal>
            <SiteImg src={data.image.src} alt={data.image.alt} sizes="(max-width: 900px) 100vw, 45vw" width={1600} height={1067} eager={lead} style={data.image.focal ? { objectPosition: data.image.focal } : undefined} />
          </figure>
        </div>
      ) : (
        <div className="container container--narrow prose">
          {head}
          {richBlocks(data.body, vars)}
        </div>
      )}
    </section>
  );
}
