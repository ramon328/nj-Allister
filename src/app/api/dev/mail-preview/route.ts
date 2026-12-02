import type { NextRequest } from "next/server";
import { renderOrderEmail, renderSaleNotice, sampleBrand, sampleOrderMailData } from "@/features/mail/templates";
import type { MailTemplateKey, OrderMailKind } from "@/features/mail/types";

// Vista previa de correos solo en desarrollo: /api/dev/mail-preview?k=received&format=text
const ORDER_KINDS: readonly OrderMailKind[] = ["received", "paid", "preparing", "shipped", "delivered", "cancelled"];
const KEYS: readonly MailTemplateKey[] = [...ORDER_KINDS, "sale_notice"];

export function GET(request: NextRequest) {
  if (process.env.NODE_ENV === "production") return new Response("Not found", { status: 404 });

  const params = request.nextUrl.searchParams;
  const k = params.get("k") ?? "";
  const key = KEYS.find((x) => x === k);
  if (!key) {
    const links = KEYS.map((x) => `<li><a href="?k=${x}">${x}</a> · <a href="?k=${x}&format=text">texto</a></li>`).join("");
    return new Response(`<!doctype html><meta charset="utf-8"><title>Correos</title><ul style="font-family:sans-serif;line-height:2">${links}</ul>`, {
      headers: { "content-type": "text/html; charset=utf-8" },
    });
  }

  const data = sampleOrderMailData();
  if (params.get("tracking") === "0") data.tracking = null;
  // El logo se sirve desde este mismo servidor para que la vista previa lo muestre.
  const brand = { ...sampleBrand(), logoUrl: `${request.nextUrl.origin}/assets/web/logo.png` };
  const mail = key === "sale_notice" ? renderSaleNotice(data, brand) : renderOrderEmail(key, data, brand);

  if (params.get("format") === "text") {
    return new Response(`Asunto: ${mail.subject}\n\n${mail.text}`, { headers: { "content-type": "text/plain; charset=utf-8" } });
  }
  return new Response(mail.html, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } });
}
