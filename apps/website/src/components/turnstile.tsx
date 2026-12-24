"use client";

import { Alert, AlertDescription } from "@schoolhub/ui";
import { type Ref, useEffect, useImperativeHandle, useRef, useState } from "react";
import { COPY } from "@/themes/default/copy";

/**
 * Cloudflare Turnstile (ADR-0041), rendered explicitly so a form can reset it after a failed
 * submit: a token is single-use, and the API has already spent it.
 *
 * With no site key the widget runs in fake mode for dev, CI and the live E2E lane: it emits
 * `pass:<action>@<host>`, the only token the API's fake verifier accepts. A production API runs
 * the real verifier, which refuses it, so a missing key fails closed.
 */

/** The actions the API checks each token against (ADR-0041 §6). */
export type TurnstileAction =
  "admissions-enquiry" | "admissions-apply" | "admissions-submit" | "admissions-request-link";

export interface TurnstileRenderOptions {
  sitekey: string;
  action: string;
  callback: (token: string) => void;
  "expired-callback": () => void;
  /** Returning true tells Turnstile the error was handled. */
  "error-callback": () => boolean;
}

interface TurnstileApi {
  render(container: HTMLElement, options: TurnstileRenderOptions): string;
  reset(widgetId: string): void;
  remove(widgetId: string): void;
}

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

export const TURNSTILE_SCRIPT_URL =
  "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";

/** One script load shared by every widget on the page; cleared once settled. */
let loading: Promise<TurnstileApi> | null = null;

/**
 * Loads the script once. Not `next/script`: its `onReady` gives no promise for a second widget
 * to wait on, and the widget must render only after the global exists.
 */
function loadTurnstile(): Promise<TurnstileApi> {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  loading ??= new Promise<TurnstileApi>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = TURNSTILE_SCRIPT_URL;
    script.async = true;
    script.addEventListener("load", () => {
      loading = null;
      if (window.turnstile) resolve(window.turnstile);
      else reject(new Error("turnstile_unavailable"));
    });
    script.addEventListener("error", () => {
      loading = null;
      reject(new Error("turnstile_unavailable"));
    });
    document.head.appendChild(script);
  });
  return loading;
}

export interface TurnstileHandle {
  /** Drops the current token and asks for a fresh one. */
  reset(): void;
}

function fakeToken(action: TurnstileAction): string {
  return `pass:${action}@${window.location.hostname}`;
}

export function Turnstile({
  siteKey,
  action,
  onToken,
  ref,
}: {
  /** The runtime `TURNSTILE_SITE_KEY`, passed from the server; empty means fake mode. */
  siteKey: string;
  action: TurnstileAction;
  /** A fresh token, or null when there is none to send. */
  onToken: (token: string | null) => void;
  ref?: Ref<TurnstileHandle>;
}) {
  const container = useRef<HTMLDivElement>(null);
  const widgetId = useRef<string | null>(null);
  // The latest callback, read by the widget's own callbacks without re-rendering the widget.
  const onTokenRef = useRef(onToken);
  const actionRef = useRef<TurnstileAction | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    onTokenRef.current = onToken;
  });

  useEffect(() => {
    // A token is bound to its action: one issued for the previous action must not be sent.
    if (actionRef.current !== null && actionRef.current !== action) onTokenRef.current(null);
    actionRef.current = action;
    if (!siteKey) {
      onTokenRef.current(fakeToken(action));
      return;
    }
    let cancelled = false;
    loadTurnstile()
      .then((api) => {
        if (cancelled || !container.current) return;
        widgetId.current = api.render(container.current, {
          sitekey: siteKey,
          action,
          callback: (token) => {
            onTokenRef.current(token);
          },
          "expired-callback": () => {
            onTokenRef.current(null);
          },
          "error-callback": () => {
            onTokenRef.current(null);
            return true;
          },
        });
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
      if (widgetId.current) window.turnstile?.remove(widgetId.current);
      widgetId.current = null;
    };
  }, [siteKey, action]);

  useImperativeHandle(
    ref,
    () => ({
      reset() {
        onTokenRef.current(null);
        if (!siteKey) {
          // The next microtask, so the caller sees the cleared token before the fresh one.
          queueMicrotask(() => {
            onTokenRef.current(fakeToken(action));
          });
          return;
        }
        if (widgetId.current) window.turnstile?.reset(widgetId.current);
      },
    }),
    [siteKey, action],
  );

  if (failed) {
    return (
      <Alert variant="destructive">
        <AlertDescription>{COPY.captcha.loadFailed}</AlertDescription>
      </Alert>
    );
  }
  return <div ref={container} aria-label={COPY.captcha.label} />;
}
