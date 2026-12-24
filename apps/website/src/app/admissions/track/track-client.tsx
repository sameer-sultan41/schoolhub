"use client";

import { ApiError } from "@schoolhub/api-client";
import { Button } from "@schoolhub/ui";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  TRACKING_PATH,
  TRACKING_TOKEN_PARAM,
  clearTrackingToken,
  readTrackingToken,
  storeTrackingToken,
  trackingHref,
} from "@/lib/application-token";
import { type PublicApplicationStatus, admissionsApi } from "@/lib/public-api";
import { COPY } from "@/themes/default/copy";
import { Documents } from "./documents";
import { Decision } from "./offer";
import { RequestLinkForm } from "./request-link-form";

const copy = COPY.admissions.track;
const LINK_PARAM = "l";
const NOT_FOUND = 404;

export interface TrackClientProps {
  apiOrigin: string;
  /** The runtime `TURNSTILE_SITE_KEY`; empty means the widget's fake mode. */
  siteKey: string;
  tenantSlug: string;
}

type State =
  | { kind: "loading" }
  | { kind: "noLink" }
  | { kind: "notFound" }
  | { kind: "failed" }
  | { kind: "ready"; token: string; application: PublicApplicationStatus };

/**
 * The API's 404 ("no such application") is the only final answer: it is the same for a wrong,
 * expired or spent token. A throttle (429), a server error or a dropped connection may pass on a
 * retry, so the token is kept.
 */
function isRefusal(error: unknown): boolean {
  return error instanceof ApiError && error.status === NOT_FOUND;
}

const dateTime = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
const formatDateTime = (iso: string) => dateTime.format(new Date(iso));

/**
 * The applicant's tracking page. The token is read from the URL fragment only: the fragment never
 * reaches a server, a CDN log or a `Referer`, where a query string would. An emailed link (`#l=`)
 * is one-use, so it leaves the address bar before anything else happens and is swapped for a
 * session token.
 */
export function TrackClient({ apiOrigin, siteKey, tenantSlug }: TrackClientProps) {
  const [state, setState] = useState<State>({ kind: "loading" });
  const started = useRef(false);
  // The one-use emailed link, kept in memory (it has left the address bar) until it is spent or
  // refused, so "Try again" after a throttled exchange still has it.
  const pendingLink = useRef<string | null>(null);
  const api = useMemo(() => admissionsApi(apiOrigin, tenantSlug), [apiOrigin, tenantSlug]);

  const load = useCallback(
    async (token: string) => {
      try {
        const application = await api.getApplication(token);
        setState({ kind: "ready", token, application });
      } catch (error) {
        if (isRefusal(error)) {
          clearTrackingToken(tenantSlug);
          setState({ kind: "notFound" });
        } else {
          setState({ kind: "failed" });
        }
      }
    },
    [api, tenantSlug],
  );

  const start = useCallback(async () => {
    const params = new URLSearchParams(window.location.hash.slice(1));
    const fromAddress = params.get(LINK_PARAM);
    if (fromAddress) {
      pendingLink.current = fromAddress;
      // Out of the address bar and the history entry before the network is touched.
      window.history.replaceState(null, "", TRACKING_PATH);
    }
    const linkToken = pendingLink.current;
    if (linkToken) {
      setState({ kind: "loading" });
      try {
        const { token } = await api.exchangeLink({ link_token: linkToken });
        pendingLink.current = null;
        storeTrackingToken(tenantSlug, token);
        window.history.replaceState(null, "", trackingHref(token));
        await load(token);
      } catch (error) {
        if (isRefusal(error)) pendingLink.current = null;
        setState({ kind: isRefusal(error) ? "notFound" : "failed" });
      }
      return;
    }
    const token = params.get(TRACKING_TOKEN_PARAM) ?? readTrackingToken(tenantSlug);
    if (!token) {
      setState({ kind: "noLink" });
      return;
    }
    storeTrackingToken(tenantSlug, token);
    await load(token);
  }, [api, load, tenantSlug]);

  useEffect(() => {
    // Strict Mode runs effects twice in development; a one-use link must be exchanged once.
    if (started.current) return;
    started.current = true;
    void start();
  }, [start]);

  const reload = useCallback(async () => {
    if (state.kind === "ready") await load(state.token);
  }, [load, state]);

  return (
    <div className="mx-auto max-w-3xl space-y-8 px-6 py-16">
      <h1 className="font-heading text-3xl font-semibold text-foreground">{copy.heading}</h1>
      <Body state={state} api={api} siteKey={siteKey} reload={reload} retry={() => void start()} />
    </div>
  );
}

function Body({
  state,
  api,
  siteKey,
  reload,
  retry,
}: {
  state: State;
  api: ReturnType<typeof admissionsApi>;
  siteKey: string;
  reload: () => Promise<void>;
  retry: () => void;
}) {
  switch (state.kind) {
    case "loading":
      return <p role="status">{copy.loading}</p>;
    case "failed":
      return (
        <div className="space-y-3">
          <p role="alert">{copy.failed}</p>
          <Button type="button" variant="outline" onClick={retry}>
            {copy.retry}
          </Button>
        </div>
      );
    case "noLink":
      return (
        <>
          <p>{copy.noLink}</p>
          <RequestLinkForm api={api} siteKey={siteKey} />
        </>
      );
    case "notFound":
      return (
        <>
          <p>{copy.notFound}</p>
          <RequestLinkForm api={api} siteKey={siteKey} />
        </>
      );
    case "ready":
      return (
        <Application
          application={state.application}
          token={state.token}
          api={api}
          reload={reload}
        />
      );
  }
}

function Application({
  application,
  token,
  api,
  reload,
}: {
  application: PublicApplicationStatus;
  token: string;
  api: ReturnType<typeof admissionsApi>;
  reload: () => Promise<void>;
}) {
  const interview = application.next_interview;
  return (
    <div className="space-y-8">
      <dl className="grid gap-3 sm:grid-cols-2">
        <Fact label={copy.applicationNo} value={application.application_no} />
        <Fact label={copy.status} value={copy.statuses[application.status]} />
        <Fact label={copy.campaign} value={application.campaign.name} />
        <Fact label={copy.className} value={application.class.name} />
      </dl>
      <Documents application={application} token={token} api={api} onChanged={reload} />
      {interview ? (
        <section className="space-y-1">
          <h2 className="font-heading text-lg font-semibold text-foreground">
            {copy.interviewHeading}
          </h2>
          <p>{formatDateTime(interview.scheduled_at)}</p>
          <p className="text-sm text-muted-foreground">
            {[copy.interviewMode[interview.mode], interview.location].filter(Boolean).join(" · ")}
          </p>
        </section>
      ) : null}
      <Decision
        application={application}
        token={token}
        api={api}
        format={formatDateTime}
        onChanged={reload}
      />
    </div>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="font-medium text-foreground">{value}</dd>
    </div>
  );
}
