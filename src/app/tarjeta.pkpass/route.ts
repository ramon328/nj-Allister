import { NextResponse } from "next/server";
import { buildApplePass } from "@/features/card/apple-pass";

export const dynamic = "force-dynamic";

/** Al abrir este link en iPhone, Safari muestra el pase con "Agregar" a Wallet. */
export async function GET(request: Request) {
  const pass = await buildApplePass();
  if (!pass) return NextResponse.redirect(new URL("/tarjeta?wallet=pendiente", request.url), 307);
  return new NextResponse(new Uint8Array(pass), {
    headers: {
      "content-type": "application/vnd.apple.pkpass",
      "content-disposition": 'inline; filename="allister-eyewear.pkpass"',
      "cache-control": "no-store",
    },
  });
}
