"use client";

import { Alert, AlertDescription, Button } from "@schoolhub/ui";
import { useCallback, useEffect, useRef, useState } from "react";
import { describeFailure } from "@/lib/admissions-errors";
import { clearApplicationToken, storeApplicationToken } from "@/lib/application-token";
import {
  admissionsApi,
  HONEYPOT_FIELD,
  type PublicAdmissionCampaign,
  type PublicApplicationCreate,
} from "@/lib/public-api";
import { COPY } from "@/themes/default/copy";
import { FieldShell } from "@/components/form-field";
import { Turnstile, type TurnstileHandle } from "@/components/turnstile";
import { type Answers, checkAnswers, parseFormFields } from "./answers";
import { Confirmation } from "./confirmation";
import { CoreFields } from "./core-fields";
import { DynamicField, SelectControl } from "./fields";
import { type RestoredDraft, useApplicationDraft } from "./use-application-draft";

const CORE_REQUIRED = [
  "applicant_name",
  "applicant_dob",
  "class_id",
  "guardian_name",
  "guardian_phone",
] as const;

/** The core inputs the form renders; a server error on any other name has no input to sit on. */
const CORE_FIELDS: readonly string[] = [...CORE_REQUIRED, "applicant_gender", "guardian_email"];

/** Everything but the campaign and the submit flag, which only a create carries. */
type ApplicationBody = Omit<PublicApplicationCreate, "campaign_id" | "submit">;
type Values = Record<string, string>;
type Load = "loading" | "ready" | "failed";
type Phase =
  | { name: "editing"; busy: "none" | "draft" | "submit"; notice: "none" | "saved" | "error" }
  | { name: "done"; applicationNo: string; token: string };

const copy = COPY.admissions.apply;
const ERRORS = COPY.admissions.errors;

/** The server names a form answer `form_data.<key>` or by its bare key; the page keys it by key. */
function errorFor(errors: Record<string, string>, name: string): string | undefined {
  return errors[name] ?? errors[`form_data.${name}`];
}

/**
 * The online application (admissions E1): the school's own form, a draft saved in the browser
 * tab's session, and one submit behind Turnstile. The Turnstile token and the session token
 * travel only as headers, never in the body.
 */
export function ApplicationForm({
  apiOrigin,
  siteKey,
  tenantSlug,
  campaignId,
}: {
  apiOrigin: string;
  siteKey: string;
  tenantSlug: string;
  /** The campaign the section is pinned to; absent means the parent chooses. */
  campaignId?: string | null;
}) {
  const [load, setLoad] = useState<Load>("loading");
  const [campaigns, setCampaigns] = useState<PublicAdmissionCampaign[]>([]);
  const [chosen, setChosen] = useState(campaignId ?? "");
  const [values, setValues] = useState<Values>({});
  const [answers, setAnswers] = useState<Answers>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [phase, setPhase] = useState<Phase>({ name: "editing", busy: "none", notice: "none" });
  const [honeypot, setHoneypot] = useState("");
  const [captcha, setCaptcha] = useState<string | null>(null);
  const turnstile = useRef<TurnstileHandle>(null);
  // Kept while a request got no answer, dropped once the API answered (see describeFailure).
  const idempotencyKey = useRef<string | null>(null);

  const api = useCallback(() => admissionsApi(apiOrigin, tenantSlug), [apiOrigin, tenantSlug]);
  // Set when the tab's saved draft belongs to a campaign that is no longer open.
  const [draftClosed, setDraftClosed] = useState(false);
  const restore = useCallback(
    (draft: RestoredDraft) => {
      if (!campaigns.some((item) => item.id === draft.campaignId)) {
        setDraftClosed(true);
        return false;
      }
      setChosen(draft.campaignId);
      setValues(draft.values);
      setAnswers(draft.answers);
      return true;
    },
    [campaigns],
  );
  const [draftToken, setDraftToken] = useApplicationDraft({
    api,
    tenantSlug,
    ready: load === "ready",
    onRestore: restore,
  });

  useEffect(() => {
    const gate = { cancelled: false };
    const stopped = () => gate.cancelled;
    async function start() {
      try {
        const open = await api().listCampaigns();
        if (stopped()) return;
        setCampaigns(open);
        setLoad("ready");
        if (!campaignId && open.length === 1 && open[0]) setChosen(open[0].id);
      } catch {
        if (!stopped()) setLoad("failed");
      }
    }
    void start();
    return () => {
      gate.cancelled = true;
    };
  }, [api, campaignId]);

  const campaign = campaigns.find((candidate) => candidate.id === chosen);
  const fields = parseFormFields(campaign?.form_schema);

  function setValue(name: string, value: string) {
    setValues((previous) => ({ ...previous, [name]: value }));
  }

  /** Checks the page's limits; on a problem, shows it and returns null. */
  function validate(): { body: ApplicationBody } | null {
    const problems: Record<string, string> = {};
    for (const name of CORE_REQUIRED) {
      if (!values[name]?.trim()) problems[name] = ERRORS.required;
    }
    const checked = checkAnswers(fields, answers);
    Object.assign(problems, checked.errors);
    setErrors(problems);
    setFormError(null);
    if (Object.keys(problems).length > 0) return null;
    if (checked.tooLarge) {
      setFormError(ERRORS.answersTooLarge);
      return null;
    }
    // Optional fields go as "" when blank, so a PATCH clears a value the parent removed.
    return {
      body: {
        applicant_name: (values.applicant_name ?? "").trim(),
        applicant_dob: values.applicant_dob ?? "",
        applicant_gender: values.applicant_gender ?? "",
        guardian_name: (values.guardian_name ?? "").trim(),
        guardian_phone: (values.guardian_phone ?? "").trim(),
        guardian_email: (values.guardian_email ?? "").trim(),
        class_id: values.class_id ?? "",
        form_data: checked.formData,
      },
    };
  }

  /** Whether the form shows an input the server's error `name` can sit on. */
  function hasInput(name: string): boolean {
    return (
      CORE_FIELDS.includes(name) ||
      fields.some((field) => name === field.key || name === `form_data.${field.key}`)
    );
  }

  /** `spent`: the failed call carried the CAPTCHA token, which the API has then used up. */
  function fail(error: unknown, spent: boolean) {
    const failure = describeFailure(error);
    if (failure.answered) idempotencyKey.current = null;
    const entries = Object.entries(failure.fields);
    // An error with no input of its own (campaign_id, form_data, an unknown key) goes in the alert.
    const stray = entries.filter(([name]) => !hasInput(name)).map(([, message]) => message);
    setErrors(failure.fields);
    if (entries.length === 0) setFormError(ERRORS.generic);
    else setFormError(stray.length > 0 ? stray.join(" ") : null);
    if (spent) turnstile.current?.reset();
  }

  async function send(submit: boolean) {
    const checked = validate();
    if (!checked) return;
    const token = draftToken;
    if ((!token || submit) && !captcha) return;
    setPhase({ name: "editing", busy: submit ? "submit" : "draft", notice: "none" });
    idempotencyKey.current ??= crypto.randomUUID();
    // Set just before a call that carries the CAPTCHA token; a PATCH never does.
    let spent = false;
    const write = { captchaToken: captcha ?? "", idempotencyKey: idempotencyKey.current };
    try {
      if (!token) {
        spent = true;
        const issued = await api().createApplication(
          { ...checked.body, campaign_id: chosen, submit, [HONEYPOT_FIELD]: honeypot },
          write,
        );
        idempotencyKey.current = null;
        setCaptcha(null);
        if (submit) {
          clearApplicationToken(tenantSlug);
          setPhase({ name: "done", applicationNo: issued.application_no, token: issued.token });
          return;
        }
        storeApplicationToken(tenantSlug, issued.token);
        setDraftToken(issued.token);
        setDraftClosed(false);
        setPhase({ name: "editing", busy: "none", notice: "saved" });
        return;
      }
      const saved = await api().patchApplication(token, checked.body);
      if (!submit) {
        setPhase({ name: "editing", busy: "none", notice: "saved" });
        return;
      }
      spent = true;
      await api().submitApplication(token, write);
      idempotencyKey.current = null;
      clearApplicationToken(tenantSlug);
      setPhase({ name: "done", applicationNo: saved.application_no, token });
    } catch (error) {
      fail(error, spent);
      setPhase({ name: "editing", busy: "none", notice: "error" });
    }
  }

  if (phase.name === "done") {
    return <Confirmation applicationNo={phase.applicationNo} token={phase.token} />;
  }

  if (load === "loading") return <p role="status">{copy.loading}</p>;
  if (load === "failed") {
    return (
      <Alert variant="destructive">
        <AlertDescription>{ERRORS.campaignsFailed}</AlertDescription>
      </Alert>
    );
  }
  // A pinned campaign that is not open (closed, unpublished) leaves nothing to apply to.
  if (campaigns.length === 0 || (campaignId && !campaigns.some((item) => item.id === campaignId))) {
    return <p>{copy.noCampaigns}</p>;
  }

  const busy = phase.busy;
  const needsCaptcha = !draftToken;
  const submitDisabled = !captcha;
  const draftDisabled = !draftToken && !captcha;

  return (
    <form
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        void send(true);
      }}
      className="space-y-6"
    >
      {draftClosed ? (
        <Alert variant="info" role="status">
          <AlertDescription>{copy.draftCampaignClosed}</AlertDescription>
        </Alert>
      ) : null}
      {!campaignId && campaigns.length > 1 ? (
        <FieldShell
          id="apply-campaign"
          label={copy.campaign}
          {...(draftToken ? { hint: copy.campaignLocked } : {})}
        >
          {(aria) => (
            <SelectControl
              id="apply-campaign"
              value={chosen}
              placeholder={copy.chooseCampaign}
              options={campaigns.map((item) => ({ value: item.id, label: item.name }))}
              onChange={setChosen}
              // A saved draft stays in its campaign: only a create carries campaign_id.
              disabled={draftToken != null}
              {...aria}
            />
          )}
        </FieldShell>
      ) : null}

      {campaign ? (
        <>
          <CoreFields
            values={values}
            errors={errors}
            classes={campaign.classes}
            onChange={setValue}
          />

          {fields.length > 0 ? (
            <fieldset className="space-y-4">
              <legend className="font-heading text-lg font-semibold text-foreground">
                {copy.moreSection}
              </legend>
              {fields.map((field) => {
                const error = errorFor(errors, field.key);
                return (
                  <DynamicField
                    key={field.key}
                    field={field}
                    value={answers[field.key]}
                    yesLabel={copy.yes}
                    choosePlaceholder={copy.chooseClass}
                    onChange={(value) => {
                      setAnswers((previous) => ({ ...previous, [field.key]: value }));
                    }}
                    {...(error ? { error } : {})}
                  />
                );
              })}
            </fieldset>
          ) : null}

          {/* Honeypot: hidden from sight, the tab order and assistive technology; people leave it empty. */}
          <div aria-hidden="true" className="sr-only">
            <label htmlFor="apply-company-website">{COPY.form.honeypotLabel}</label>
            <input
              id="apply-company-website"
              name={HONEYPOT_FIELD}
              type="text"
              tabIndex={-1}
              autoComplete="off"
              data-1p-ignore
              data-lpignore="true"
              value={honeypot}
              onChange={(event) => {
                setHoneypot(event.target.value);
              }}
            />
          </div>

          <Turnstile
            ref={turnstile}
            siteKey={siteKey}
            action={needsCaptcha ? "admissions-apply" : "admissions-submit"}
            onToken={setCaptcha}
          />

          {formError ? (
            <Alert variant="destructive">
              <AlertDescription>{formError}</AlertDescription>
            </Alert>
          ) : null}
          {phase.notice === "saved" ? (
            <Alert variant="success" role="status">
              <AlertDescription>{copy.draftSaved}</AlertDescription>
            </Alert>
          ) : null}
          {submitDisabled ? (
            <p className="text-sm text-muted-foreground">{copy.captchaNeeded}</p>
          ) : null}

          <div className="flex flex-wrap gap-3">
            <Button
              type="submit"
              disabled={submitDisabled}
              isLoading={busy === "submit"}
              loadingLabel={copy.submitting}
            >
              {copy.submit}
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={draftDisabled}
              isLoading={busy === "draft"}
              loadingLabel={copy.savingDraft}
              onClick={() => {
                void send(false);
              }}
            >
              {copy.saveDraft}
            </Button>
          </div>
        </>
      ) : null}
    </form>
  );
}
