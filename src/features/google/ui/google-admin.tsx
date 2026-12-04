"use client";
import { useState, useTransition } from "react";
import { Banner, Btn, Field, Input, Select } from "@/components/ui";
import type { MerchantAccount, MerchantDataSource } from "@/lib/google/merchant";
import { createMerchantFeed, disconnectGoogle, fetchMerchantFeedNow, registerMerchantProject, saveMerchantAccount, type GoogleActionResult } from "../actions";
import s from "@/features/meta/ui/meta.module.css";

function Result({ state }: { state: GoogleActionResult | null }) {
  return state ? <Banner tone={state.ok ? "success" : "error"}>{state.message}</Banner> : null;
}

export function DisconnectGoogleButton({ email }: { email: string }) {
  const [state, setState] = useState<GoogleActionResult | null>(null);
  const [pending, start] = useTransition();
  return (
    <div>
      <Btn
        type="button"
        variant="ghost"
        className="btn--danger"
        loading={pending}
        onClick={() => {
          if (confirm(`¿Desconectar Google (${email})? Merchant Center sigue descargando el feed; solo deja de verse el estado aquí.`)) start(async () => setState(await disconnectGoogle()));
        }}
      >
        Desconectar
      </Btn>
      {state && !state.ok ? <Banner tone="error">{state.message}</Banner> : null}
    </div>
  );
}

/** Elegir la cuenta de Merchant Center (y, si ya hay una, la fuente de datos existente). */
export function MerchantPicker({ accounts, initial, dataSources }: { accounts: MerchantAccount[]; initial: { merchant_id: string; datasource_id: string }; dataSources: MerchantDataSource[] }) {
  const [sel, setSel] = useState(initial);
  const [state, setState] = useState<GoogleActionResult | null>(null);
  const [pending, start] = useTransition();
  const sameAccount = sel.merchant_id === initial.merchant_id;
  return (
    <form
      className="aform stack"
      onSubmit={(e) => {
        e.preventDefault();
        start(async () => setState(await saveMerchantAccount(sel)));
      }}
    >
      <h2 className="h4">Cuenta de Merchant Center</h2>
      <div className={s.picker}>
        <Field label="Cuenta" name="merchant_id" hint={accounts.length ? undefined : "La cuenta de Google conectada no tiene acceso a ninguna cuenta de Merchant Center."}>
          <Select id="merchant_id" value={sel.merchant_id} onChange={(e) => setSel({ merchant_id: e.target.value, datasource_id: "" })}>
            <option value="">—</option>
            {accounts.map((a) => <option key={a.id} value={a.id}>{a.name} ({a.id}){a.test ? " · prueba" : ""}</option>)}
          </Select>
        </Field>
        {sameAccount && dataSources.length ? (
          <Field label="Fuente de datos (opcional)" name="datasource_id" hint="Si ya tienes una fuente con el catálogo, elígela. Si no, créala abajo.">
            <Select id="datasource_id" value={sel.datasource_id} onChange={(e) => setSel((v) => ({ ...v, datasource_id: e.target.value }))}>
              <option value="">—</option>
              {dataSources.map((d) => <option key={d.id} value={d.id}>{d.name}{d.primary ? "" : " (complementaria)"}</option>)}
            </Select>
          </Field>
        ) : null}
      </div>
      <div className={s.row}>
        <Btn type="submit" loading={pending} disabled={!sel.merchant_id}>Guardar cuenta</Btn>
      </div>
      <Result state={state} />
    </form>
  );
}

/** Registro del proyecto. Sin registrar, Google no deja listar cuentas: si no se conoce el ID, se escribe a mano. */
export function RegisterProjectButton({ merchantId }: { merchantId?: string }) {
  const [id, setId] = useState(merchantId ?? "");
  const [state, setState] = useState<GoogleActionResult | null>(null);
  const [pending, start] = useTransition();
  const valid = /^\d{1,20}$/.test(id.trim());
  return (
    <form
      className="stack"
      onSubmit={(e) => {
        e.preventDefault();
        start(async () => setState(await registerMerchantProject({ merchant_id: id.trim() })));
      }}
    >
      {merchantId ? null : (
        <Field label="ID de la cuenta de Merchant Center" name="gmc_id" hint="Número arriba a la derecha en merchants.google.com, junto al nombre de la tienda.">
          <Input id="gmc_id" inputMode="numeric" autoComplete="off" value={id} onChange={(e) => setId(e.target.value)} placeholder="123456789" />
        </Field>
      )}
      <div className={s.row}>
        <Btn type="submit" loading={pending} disabled={!valid}>
          Registrar proyecto
        </Btn>
      </div>
      <Result state={state} />
    </form>
  );
}

export function CreateFeedButton({ feedUrl }: { feedUrl: string }) {
  const [state, setState] = useState<GoogleActionResult | null>(null);
  const [pending, start] = useTransition();
  return (
    <div className="stack">
      <p className="muted">Crea en Merchant Center una fuente de datos que descarga <code>{feedUrl}</code> todos los días a las 03:00 (Chile, español).</p>
      <div className={s.row}>
        <Btn type="button" loading={pending} onClick={() => start(async () => setState(await createMerchantFeed()))}>
          Conectar catálogo
        </Btn>
      </div>
      <Result state={state} />
    </div>
  );
}

export function FetchNowButton() {
  const [state, setState] = useState<GoogleActionResult | null>(null);
  const [pending, start] = useTransition();
  return (
    <div className="stack">
      <div className={s.row}>
        <Btn type="button" variant="ghost" icon={false} loading={pending} onClick={() => start(async () => setState(await fetchMerchantFeedNow()))}>
          Actualizar ahora
        </Btn>
      </div>
      <Result state={state} />
    </div>
  );
}
