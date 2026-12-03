"use client";
import { btn } from "@/features/admin/ui/page";
import { Icon } from "@/features/admin/ui/icons";

export function PrintButton() {
  return <button type="button" className={btn.primary} onClick={() => window.print()}><Icon name="print" />Imprimir</button>;
}
