"use client";
import { useState, useTransition } from "react";
import { Banner, Btn } from "@/components/ui";
import { initialFormState, type FormState } from "@/lib/form-state";
import { sendKlaviyoTestEvent, testKlaviyoConnection } from "../actions";

/** Botones del panel: probar la llave privada y mandar un evento de prueba. */
export function KlaviyoControls() {
  const [state, setState] = useState<FormState>(initialFormState);
  const [pending, start] = useTransition();
  const [which, setWhich] = useState<"test" | "event" | null>(null);
  const run = (kind: "test" | "event") => {
    setWhich(kind);
    start(async () => setState(await (kind === "test" ? testKlaviyoConnection() : sendKlaviyoTestEvent())));
  };
  return (
    <div className="stack">
      <div className="aform__row">
        <Btn type="button" size="sm" loading={pending && which === "test"} disabled={pending} onClick={() => run("test")}>
          Probar conexión
        </Btn>
        <Btn type="button" size="sm" variant="ghost" icon={false} loading={pending && which === "event"} disabled={pending} onClick={() => run("event")}>
          Enviar evento de prueba
        </Btn>
      </div>
      {state.message ? (
        <Banner tone={state.status === "error" ? "error" : "success"}>
          {state.message}
        </Banner>
      ) : null}
    </div>
  );
}
