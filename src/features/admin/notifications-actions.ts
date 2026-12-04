"use server";
import { assertAdmin } from "@/lib/auth/session";
import { loadAdminNotifications, type AdminNotification } from "./notifications";

/** La campana pide los avisos al abrirse y cada minuto mientras el panel está a la vista. */
export async function refreshAdminNotifications(): Promise<AdminNotification[]> {
  await assertAdmin();
  return loadAdminNotifications();
}
