import { SafeImage } from "./safe-image";
import { formatCLP, pctOff } from "@/lib/format";
import type { ProductCard as Card } from "../queries";
import { FavoriteButton } from "@/features/account/ui/favorite-button";

const KIND: Record<string, string> = { sol: "Sol", optico: "Óptico", lectura: "Lectura" };

export function ProductCard({ p, priority = false, href, liked, reel = false }: { p: Card; priority?: boolean; href?: string; liked?: boolean; reel?: boolean }) {
  const off = pctOff(p.price_clp, p.compare_price_clp);
  const hover = p.gallery_images?.[0];
  // El corazón va fuera del enlace (un botón dentro de <a> es HTML inválido) y se posiciona sobre la foto.
  return (
    <div className="pcard-wrap">
      <a href={href ?? `/lentes/${p.slug}`} className="pcard" data-cursor="Ver">
        <figure className="pcard__media">
          {p.image_url ? <SafeImage src={p.image_url} alt={p.name} width={640} height={640} sizes="(max-width: 768px) 50vw, 25vw" priority={priority} className="pcard__img" /> : <span className="pcard__ph" />}
          {hover ? <SafeImage src={hover} alt="" width={640} height={640} sizes="(max-width: 768px) 50vw, 25vw" className="pcard__img pcard__img--alt" aria-hidden="true" fallback={null} /> : null}
          {off > 0 ? <span className="badge badge--accent">−{off}%</span> : null}
          {p.stock <= 0 ? <span className="badge">Agotado</span> : null}
          {reel && p.stock > 0 ? <span className="badge" style={{ top: "auto", bottom: "0.9rem" }} title="Sale en uno de nuestros reels">En reel</span> : null}
        </figure>
        <div className="pcard__body">
          <p className="pcard__kicker">{KIND[p.kind]}{p.color_label ? ` · ${p.color_label}` : ""}</p>
          <h3 className="pcard__name">{p.name}</h3>
          <p className="pcard__price">
            <span>{formatCLP(p.price_clp)}</span>
            {p.compare_price_clp ? <s>{formatCLP(p.compare_price_clp)}</s> : null}
          </p>
        </div>
      </a>
      <FavoriteButton productId={p.id} productName={p.name} initialLiked={liked} />
    </div>
  );
}
