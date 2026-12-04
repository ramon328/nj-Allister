import type { SectionType } from "../schemas";

/* Miniaturas esquemáticas de cada tipo de sección (biblioteca "Agregar sección" y lista lateral).
   Dibujos de línea en la paleta del sitio: crema, tinta y un toque dorado. */

const INK = "currentColor";
const GOLD = "var(--accent)";

export function SectionGlyph({ type, size = "lg" }: { type: SectionType; size?: "sm" | "lg" }) {
  const sm = size === "sm";
  return (
    <svg viewBox="0 0 120 72" className={sm ? "glyph glyph--sm" : "glyph"} aria-hidden="true" fill="none" stroke={INK} strokeWidth={sm ? 5 : 1.5} strokeLinecap="round">
      {sm ? SMALL[type] : LARGE[type]}
    </svg>
  );
}

const LARGE: Record<SectionType, React.ReactNode> = {
  hero: (
    <>
      <rect x="4" y="4" width="112" height="64" rx="6" fill="rgba(21,19,17,0.06)" />
      <path d="M16 30h44M16 38h34" strokeWidth="4" />
      <path d="M16 38h34" stroke={GOLD} strokeWidth="4" />
      <rect x="16" y="48" width="22" height="8" rx="4" fill={INK} stroke="none" />
      <rect x="42" y="48" width="22" height="8" rx="4" />
    </>
  ),
  category_tiles: (
    <>
      <path d="M8 12h30" strokeWidth="3" />
      {[8, 46, 84].map((x) => <rect key={x} x={x} y="22" width="30" height="42" rx="5" fill="rgba(21,19,17,0.06)" />)}
      {[14, 52, 90].map((x) => <path key={x} d={`M${x} 56h16`} stroke={GOLD} strokeWidth="3" />)}
    </>
  ),
  product_row: (
    <>
      <path d="M8 12h36" strokeWidth="3" />
      {[8, 36, 64, 92].map((x) => (
        <g key={x}>
          <rect x={x} y="22" width="22" height="26" rx="4" fill="rgba(21,19,17,0.06)" />
          <path d={`M${x} 56h18M${x} 62h10`} />
        </g>
      ))}
    </>
  ),
  banner: (
    <>
      <rect x="4" y="14" width="112" height="44" rx="6" fill="rgba(21,19,17,0.06)" />
      <path d="M62 30h40M62 37h30" strokeWidth="3.5" />
      <path d="M62 37h30" stroke={GOLD} strokeWidth="3.5" />
      <rect x="62" y="44" width="20" height="7" rx="3.5" fill={INK} stroke="none" />
    </>
  ),
  benefits: (
    <>
      {[10, 46, 82].map((x) => (
        <g key={x}>
          <circle cx={x + 14} cy="28" r="9" stroke={GOLD} />
          <path d={`M${x + 4} 46h20M${x + 7} 53h14`} />
        </g>
      ))}
    </>
  ),
  editorial: (
    <>
      <path d="M8 12h36" strokeWidth="3" />
      {[8, 46, 84].map((x) => (
        <g key={x}>
          <rect x={x} y="22" width="28" height="24" rx="4" fill="rgba(21,19,17,0.06)" />
          <path d={`M${x} 53h26M${x} 60h18`} />
        </g>
      ))}
    </>
  ),
  faq: (
    <>
      <path d="M8 12h36" strokeWidth="3" />
      {[24, 38, 52].map((y) => (
        <g key={y}>
          <path d={`M8 ${y}h96`} stroke="rgba(21,19,17,0.15)" />
          <path d={`M10 ${y - 5}h50`} />
          <path d={`M106 ${y - 7}v4M104 ${y - 5}h4`} stroke={GOLD} />
        </g>
      ))}
    </>
  ),
  instagram: (
    <>
      {[0, 1, 2, 3].map((c) => [0, 1].map((r) => <rect key={`${c}${r}`} x={8 + c * 27} y={10 + r * 27} width="23" height="23" rx="4" fill="rgba(21,19,17,0.06)" />))}
      <circle cx="60" cy="36" r="6" stroke={GOLD} />
    </>
  ),
  text: (
    <>
      <path d="M30 16h60" strokeWidth="3.5" />
      <path d="M22 30h76M22 38h76M22 46h60M22 54h70" />
    </>
  ),
  social_reels: (
    <>
      {[10, 46, 82].map((x) => <rect key={x} x={x} y="6" width="28" height="48" rx="5" fill="rgba(21,19,17,0.06)" />)}
      {[10, 46, 82].map((x) => <path key={`p${x}`} d={`M${x + 11} 24l8 5-8 5z`} stroke={GOLD} />)}
      {[10, 46, 82].map((x) => <path key={`l${x}`} d={`M${x} 62h20`} />)}
    </>
  ),
  prose: (
    <>
      <path d="M10 12h22" stroke={GOLD} />
      <path d="M10 20h40" strokeWidth="3.5" />
      <path d="M10 32h30" strokeWidth="2.5" />
      <path d="M10 40h56M10 46h50M10 52h56M10 58h40" />
      <rect x="76" y="12" width="36" height="48" rx="5" fill="rgba(21,19,17,0.06)" />
    </>
  ),
};

const SMALL: Record<SectionType, React.ReactNode> = {
  hero: <><rect x="10" y="10" width="100" height="52" rx="8" /><path d="M28 32h40M28 44h26" /></>,
  category_tiles: <>{[10, 46, 82].map((x) => <rect key={x} x={x} y="14" width="28" height="44" rx="6" />)}</>,
  product_row: <>{[8, 36, 64, 92].map((x) => <rect key={x} x={x} y="18" width="20" height="36" rx="5" />)}</>,
  banner: <><rect x="8" y="16" width="104" height="40" rx="8" /><path d="M64 32h32M64 42h20" /></>,
  benefits: <>{[24, 60, 96].map((x) => <circle key={x} cx={x} cy="36" r="13" />)}</>,
  editorial: <>{[10, 46, 82].map((x) => <rect key={x} x={x} y="16" width="28" height="40" rx="6" />)}</>,
  faq: <><path d="M12 20h96M12 36h96M12 52h96" /></>,
  instagram: <>{[10, 40, 70].map((x) => <rect key={x} x={x} y="20" width="26" height="32" rx="5" />)}<rect x="100" y="20" width="10" height="32" rx="4" /></>,
  text: <><path d="M24 18h72M16 36h88M16 54h64" /></>,
  prose: <><path d="M12 16h50M12 32h46M12 46h46M12 60h30" /><rect x="72" y="14" width="36" height="46" rx="6" /></>,
  social_reels: <>{[12, 48, 84].map((x) => <rect key={x} x={x} y="10" width="24" height="44" rx="5" />)}{[12, 48, 84].map((x) => <path key={`p${x}`} d={`M${x + 9} 27l7 5-7 5z`} />)}</>,
};
