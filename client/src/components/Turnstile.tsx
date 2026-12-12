import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";

// Case anti-robot Cloudflare Turnstile.
// Sans VITE_TURNSTILE_SITE_KEY (développement local), rien n'est affiché
// et l'API locale ne demande pas de vérification.
export const TURNSTILE_SITE_KEY: string = import.meta.env.VITE_TURNSTILE_SITE_KEY ?? "";

type TurnstileApi = {
  render: (el: HTMLElement, options: Record<string, unknown>) => string;
  reset: (widgetId?: string) => void;
  remove: (widgetId: string) => void;
};

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

const SCRIPT_URL = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
let scriptPromise: Promise<void> | null = null;

function loadScript(): Promise<void> {
  if (window.turnstile) return Promise.resolve();
  scriptPromise ??= new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = SCRIPT_URL;
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => {
      scriptPromise = null;
      reject(new Error("Turnstile indisponible"));
    };
    document.head.appendChild(script);
  });
  return scriptPromise;
}

export type TurnstileHandle = {
  /** Jeton à envoyer à l'API ("" tant que la vérification n'est pas faite). */
  getToken: () => string;
  /** Un jeton ne sert qu'une fois : réinitialiser après chaque envoi. */
  reset: () => void;
};

export const Turnstile = forwardRef<TurnstileHandle>(function Turnstile(_props, ref) {
  const container = useRef<HTMLDivElement>(null);
  const widgetId = useRef<string | null>(null);
  const token = useRef("");
  const [failed, setFailed] = useState(false);

  useImperativeHandle(ref, () => ({
    getToken: () => token.current,
    reset: () => {
      token.current = "";
      if (widgetId.current) window.turnstile?.reset(widgetId.current);
    },
  }));

  useEffect(() => {
    if (!TURNSTILE_SITE_KEY) return;
    let cancelled = false;

    loadScript()
      .then(() => {
        if (cancelled || !container.current || !window.turnstile) return;
        widgetId.current = window.turnstile.render(container.current, {
          sitekey: TURNSTILE_SITE_KEY,
          language: "fr",
          theme: "auto",
          "response-field": false,
          callback: (value: string) => {
            token.current = value;
          },
          "expired-callback": () => {
            token.current = "";
          },
          "error-callback": () => {
            token.current = "";
          },
        });
      })
      .catch(() => setFailed(true));

    return () => {
      cancelled = true;
      if (widgetId.current) window.turnstile?.remove(widgetId.current);
      widgetId.current = null;
    };
  }, []);

  if (!TURNSTILE_SITE_KEY) return null;

  return (
    <div>
      <div ref={container} className="min-h-[65px]" />
      {failed && (
        <p className="mt-2 text-sm text-red-600">
          La vérification anti-robot n’a pas pu se charger. Vérifiez votre connexion puis rechargez la page.
        </p>
      )}
    </div>
  );
});
