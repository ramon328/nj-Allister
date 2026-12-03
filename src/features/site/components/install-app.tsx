"use client";
import { useId, useState, useSyncExternalStore } from "react";

/* "Instalar app" del footer: deja la tienda como app en el escritorio del PC o en la pantalla de inicio del teléfono.
   Chrome, Edge y Android abren su ventana de instalación; Safari (iPhone/iPad/Mac) no tiene esa ventana,
   así que se muestran los pasos. Si ya se abrió como app, no se muestra nada. */

type InstallPromptEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: "accepted" | "dismissed" }> };
type Platform = "server" | "installed" | "prompt" | "ios" | "mac-safari" | "android" | "desktop";

// El navegador puede avisar que la tienda es instalable antes de que el footer se hidrate: se guarda desde que carga el módulo.
let deferred: InstallPromptEvent | null = null;
let installed = false;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    deferred = e as InstallPromptEvent;
    emit();
  });
  window.addEventListener("appinstalled", () => {
    deferred = null;
    installed = true;
    emit();
  });
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  const mq = window.matchMedia("(display-mode: standalone)");
  mq.addEventListener("change", cb);
  return () => {
    listeners.delete(cb);
    mq.removeEventListener("change", cb);
  };
}

function platform(): Platform {
  const nav = navigator as Navigator & { standalone?: boolean };
  if (installed || nav.standalone || window.matchMedia("(display-mode: standalone)").matches) return "installed";
  if (deferred) return "prompt";
  const ua = nav.userAgent;
  const iPadOS = /Macintosh/.test(ua) && nav.maxTouchPoints > 1;
  if (/iPhone|iPad|iPod/.test(ua) || iPadOS) return "ios";
  if (/Macintosh/.test(ua) && /Safari/.test(ua) && !/Chrome|Chromium|Edg|Firefox/.test(ua)) return "mac-safari";
  if (/Android/.test(ua)) return "android";
  return "desktop";
}

const STEPS: Record<"ios" | "mac-safari" | "android" | "desktop", string[]> = {
  ios: ["Abre la tienda en Safari.", "Toca el botón Compartir (el cuadrado con la flecha hacia arriba).", "Elige «Agregar a inicio» y luego «Agregar»."],
  "mac-safari": ["En la barra de menú de Safari, abre «Archivo».", "Elige «Agregar al Dock» y confirma.", "La tienda queda en el Dock y en Aplicaciones."],
  android: ["Abre el menú del navegador (⋮, arriba a la derecha).", "Toca «Instalar app» o «Agregar a pantalla principal».", "Confirma y la tienda queda con su ícono en tu teléfono."],
  desktop: ["Usa Chrome o Edge en el computador.", "Haz clic en el ícono de instalar al final de la barra de direcciones, o en el menú ⋮ → «Transmitir, guardar y compartir» → «Instalar página como app».", "La tienda queda en el escritorio y en el menú de inicio."],
};

export function InstallApp() {
  const p = useSyncExternalStore(subscribe, platform, () => "server" as const);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const panelId = useId();
  if (p === "server" || p === "installed") return null;

  async function onClick() {
    if (p !== "prompt" || !deferred) {
      setOpen((v) => !v);
      return;
    }
    setBusy(true);
    try {
      await deferred.prompt();
      await deferred.userChoice;
    } finally {
      deferred = null; // el aviso del navegador se usa una sola vez
      setBusy(false);
      emit();
    }
  }

  const steps = p === "prompt" ? null : STEPS[p];
  return (
    <div className="footer__app">
      <button type="button" className="footer__app-btn" onClick={onClick} disabled={busy} aria-expanded={steps ? open : undefined} aria-controls={steps ? panelId : undefined}>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <rect x="6" y="2.5" width="12" height="19" rx="2.5" />
          <path d="M12 7v7M9 11l3 3 3-3M10.5 18.5h3" />
        </svg>
        <span>
          <strong>Instalar app</strong>
          <small>En tu computador o teléfono</small>
        </span>
      </button>
      {steps && open ? (
        <ol id={panelId} className="footer__app-steps">
          {steps.map((s) => <li key={s}>{s}</li>)}
        </ol>
      ) : null}
    </div>
  );
}
