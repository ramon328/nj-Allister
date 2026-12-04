"use client";
import { useActionState, useState, useTransition } from "react";
import { Banner, Btn, Field, Select } from "@/components/ui";
import { initialFormState, type FormState } from "@/lib/form-state";
import { disconnectTikTok, refreshTikTok, selectTikTokAdvertiser } from "../actions";

export function AdvertiserPicker({ options, current }: { options: Array<{ id: string; name: string; currency: string | null }>; current: string | null }) {
  const [state, action, pending] = useActionState(selectTikTokAdvertiser, initialFormState);
  return (
    <form action={action} className="aform">
      <Field label="Cuenta publicitaria de TikTok" name="advertiser_id" hint="Solo aparecen las cuentas que autorizaste al conectar.">
        <Select id="advertiser_id" name="advertiser_id" defaultValue={current ?? ""} required>
          <option value="" disabled>
            Elige una cuenta…
          </option>
          {options.map((o) => (
            <option key={o.id} value={o.id}>
              {o.name} ({o.id}){o.currency ? ` · ${o.currency}` : ""}
            </option>
          ))}
        </Select>
      </Field>
      <div className="aform__row">
        <Btn type="submit" loading={pending}>
          Usar esta cuenta
        </Btn>
      </div>
      {state.message ? <Banner tone={state.status === "error" ? "error" : "success"}>{state.message}</Banner> : null}
    </form>
  );
}

export function DisconnectTikTokButton({ flow, label }: { flow: "ads" | "account"; label: string }) {
  const [state, setState] = useState<FormState>(initialFormState);
  const [pending, start] = useTransition();
  return (
    <div className="aform__row">
      <Btn
        type="button"
        variant="ghost"
        className="btn--danger"
        icon={false}
        loading={pending}
        onClick={() => {
          if (confirm(`¿Desconectar ${label}? Se quita la autorización de la app en TikTok.`)) start(async () => setState(await disconnectTikTok(flow)));
        }}
      >
        Desconectar
      </Btn>
      {state.status === "error" && state.message ? <Banner tone="error">{state.message}</Banner> : null}
    </div>
  );
}

export function RefreshTikTokButton() {
  const [pending, start] = useTransition();
  return (
    <Btn type="button" variant="ghost" icon={false} size="sm" loading={pending} onClick={() => start(async () => void (await refreshTikTok()))}>
      Actualizar datos
    </Btn>
  );
}
