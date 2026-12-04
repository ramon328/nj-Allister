"use client";
import { useActionState, useState } from "react";
import { Banner, Btn, Field, Input, Textarea } from "@/components/ui";
import { initialFormState } from "@/lib/form-state";
import type { CollectionView, OptionPresetRow, ProductOption } from "@/lib/supabase/database.types";
import { bulkApplyPreset, savePreset, type BulkPresetState } from "../actions";
import { cleanOptions, OptionsEditor } from "./options-editor";

/** /admin/productos: aplicar un preset de opciones a una colección o tipo (con confirmación) y editar presets. */
export function PresetsPanel({ presets, collections }: { presets: OptionPresetRow[]; collections: CollectionView[] }) {
  const [bulk, bulkAction, bulkPending] = useActionState(bulkApplyPreset, { status: "idle" } as BulkPresetState);
  const [presetId, setPresetId] = useState(presets[0]?.id ?? "");
  const [collectionId, setCollectionId] = useState(collections.find((c) => c.slug === "filtro-azul")?.id ?? "");
  const [kind, setKind] = useState("");
  const [mode, setMode] = useState<"aplicar" | "quitar">("aplicar");
  // La revisión (dry run) vale solo para la selección con la que se hizo.
  const sig = `${presetId}|${collectionId}|${kind}|${mode}`;
  const [checkedSig, setCheckedSig] = useState<string | null>(null);
  const reviewed = checkedSig === sig && bulk.status === "idle" && bulk.count !== undefined;

  return (
    <details className="acollapse presets">
      <summary>Opciones por colección (presets de aumento)</summary>
      <form action={bulkAction} className="aform presets__bulk" onSubmit={(e) => { const sub = (e.nativeEvent as SubmitEvent).submitter; if (sub?.getAttribute("value") === "1") setCheckedSig(sig); }}>
        <p className="muted">Copia las opciones del preset (p. ej. Aumento: Neutros, +0.50 … +3.00) en todos los productos de una colección o tipo, incluidos los ocultos. Primero revisa cuántos cambian.</p>
        <div className="presets__row">
          <label className="field-group"><span className="field-label">Preset</span>
            <select name="preset_id" className="input input--select" value={presetId} onChange={(e) => setPresetId(e.target.value)}>{presets.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
          <label className="field-group"><span className="field-label">Colección</span>
            <select name="collection_id" className="input input--select" value={collectionId} onChange={(e) => setCollectionId(e.target.value)}><option value="">Todas</option>{collections.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
          <label className="field-group"><span className="field-label">Tipo</span>
            <select name="kind" className="input input--select" value={kind} onChange={(e) => setKind(e.target.value)}><option value="">Todos</option><option value="sol">Sol</option><option value="optico">Óptico</option><option value="lectura">Lectura</option></select></label>
          <label className="field-group"><span className="field-label">Acción</span>
            <select name="mode" className="input input--select" value={mode} onChange={(e) => setMode(e.target.value as "aplicar" | "quitar")}><option value="aplicar">Aplicar opciones</option><option value="quitar">Quitar opciones</option></select></label>
        </div>
        {reviewed ? <input type="hidden" name="expected" value={String(bulk.count)} /> : null}
        <div className="aform__row">
          <Btn type="submit" name="dry_run" value="1" variant="ghost" icon={false} loading={bulkPending && !reviewed}>Revisar cuántos cambian</Btn>
          {reviewed && (bulk.count ?? 0) > 0 ? (
            <Btn type="submit" name="dry_run" value="0" icon={false} loading={bulkPending} onClick={(e) => { if (!confirm(`¿${mode === "aplicar" ? "Aplicar el preset" : "Quitar las opciones"} en ${bulk.count} producto(s)?`)) e.preventDefault(); }}>
              {mode === "aplicar" ? "Aplicar" : "Quitar"} en {bulk.count} producto(s)
            </Btn>
          ) : null}
        </div>
        {bulk.message ? <Banner tone={bulk.status === "error" ? "error" : bulk.status === "success" ? "success" : "info"}>{bulk.message}</Banner> : null}
      </form>
      {presets.map((p) => <PresetForm key={p.id} preset={p} />)}
    </details>
  );
}

function PresetForm({ preset }: { preset: OptionPresetRow }) {
  const [state, action, pending] = useActionState(savePreset, initialFormState);
  const [options, setOptions] = useState<ProductOption[]>(preset.options);
  const fe = state.fieldErrors ?? {};
  return (
    <form action={action} className="aform presets__edit">
      <h3 className="h3">Editar preset · {preset.name}</h3>
      <input type="hidden" name="id" value={preset.id} />
      <input type="hidden" name="options" value={JSON.stringify(cleanOptions(options))} />
      <div className="aform__grid">
        <Field label="Nombre" name="name" error={fe.name}><Input name="name" defaultValue={preset.name} error={fe.name} /></Field>
        <Field label="Dirección web" name="slug" error={fe.slug}><Input name="slug" defaultValue={preset.slug} error={fe.slug} /></Field>
      </div>
      <OptionsEditor value={options} onChange={setOptions} error={fe.options} />
      <Field label="Características de los cristales" name="lens_info" hint="La heredan los productos con este preset que no tienen texto propio." error={fe.lens_info}>
        <Textarea name="lens_info" rows={5} maxLength={1200} defaultValue={preset.lens_info ?? ""} error={fe.lens_info} />
      </Field>
      <p className="field-msg">Cambiar los valores aquí no modifica productos ya aplicados: vuelve a aplicar el preset arriba.</p>
      {state.message ? <Banner tone={state.status === "error" ? "error" : "success"}>{state.message}</Banner> : null}
      <div className="aform__row"><Btn type="submit" loading={pending} icon={false}>Guardar preset</Btn></div>
    </form>
  );
}
