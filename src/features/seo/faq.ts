import type { Faq } from "@/features/cms/schemas";
import { fill, type TokenVars } from "@/features/cms/tokens";

/**
 * FAQ en texto plano para el JSON-LD FAQPage, desde site_faqs (lo mismo que se ve en la página):
 * variables resueltas y los [enlaces](/ruta) reducidos a su texto.
 */
export function faqsForLd(faqs: Faq[], vars: TokenVars): { q: string; a: string }[] {
  return faqs.map((f) => ({
    q: fill(f.question, vars),
    a: fill(f.answer, vars).replace(/\[([^\]]+)\]\([^)\s]+\)/g, "$1").replace(/\s+/g, " ").trim(),
  }));
}
