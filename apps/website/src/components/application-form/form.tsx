"use client";

import { Alert, AlertDescription, Button } from "@schoolhub/ui";
import { useCallback, useEffect, useRef, useState } from "react";
import { describeFailure } from "@/lib/admissions-errors";
import {
  clearApplicationToken,
  readApplicationToken,
  storeApplicationToken,
} from "@/lib/application-token";
import {
  admissionsApi,
  type PublicAdmissionCampaign,
  type PublicApplicationCreate,
} from "@/lib/public-api";
import { COPY } from "@/themes/default/copy";
import { Turnstile, type TurnstileHandle } from "@/components/turnstile";
import { type Answers, checkAnswers, parseFormFields } from "./answers";
import { Confirmation } from "./confirmation";
import { CoreFields } from "./core-fields";
import { DynamicField, FieldShell, SelectControl } from "./fields";
const CORE_REQUIRED = [
  "applicant_name",
  "applicant_dob",
  "class_id",
  "guardian_name",
  "guardian_phone",
] as const;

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
  const [captcha, setCaptcha] = useState<string | null>(null);
  const [draftToken, setDraftToken] = useState<string | null>(null);
  const turnstile = useRef<TurnstileHandle>(null);
  // Kept while a request got no answer, dropped once the API answered (see describeFailure).
  const idempotencyKey = useRef<string | null>(null);

  const api = useCallback(() => admissionsApi(apiOrigin, tenantSlug), [apiOrigin, tenantSlug]);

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
        return;
      }
      const token = readApplicationToken(tenantSlug);
      if (!token) return;
      try {
        const draft = await api().getApplication(token);
        if (stopped()) return;
        setDraftToken(token);
        setChosen(draft.campaign.id);
        setValues({
          applicant_name: draft.applicant_name,
          applicant_dob: draft.applicant_dob,
          applicant_gender: draft.applicant_gender,
          class_id: draft.class.id,
          guardian_name: draft.guardian_name,
          guardian_phone: draft.guardian_phone,
          guardian_email: draft.guardian_email,
        });
        const saved = draft.form_data;
        if (saved && typeof saved === "object") {
          setAnswers(
            Object.fromEntries(
              Object.entries(saved).map(([key, value]) => [
                key,
                typeof value === "boolean" ? value : String(value),
              ]),
            ),
          );
        }
      } catch {
        // A token the API no longer honours (a submitted or expired draft): start afresh.
        clearApplicationToken(tenantSlug);
      }
    }
    void start();
    return () => {
      gate.cancelled = true;
    };
  }, [api, campaignId, tenantSlug]);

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
    const email = values.guardian_email?.trim();
    const gender = values.applicant_gender;
    return {
      body: {
        applicant_name: (values.applicant_name ?? "").trim(),
        applicant_dob: values.applicant_dob ?? "",
        ...(gender ? { applicant_gender: gender } : {}),
        guardian_name: (values.guardian_name ?? "").trim(),
        guardian_phone: (values.guardian_phone ?? "").trim(),
        ...(email ? { guardian_email: email } : {}),
        class_id: values.class_id ?? "",
        form_data: checked.formData,
      },
    };
  }

  function fail(error: unknown) {
    const failure = describeFailure(error);
    if (failure.answered) idempotencyKey.current = null;
    const named = Object.keys(failure.fields).length > 0;
    setErrors(failure.fields);
    setFormError(named ? null : ERRORS.generic);
    // The API has spent the token whatever the outcome.
    turnstile.current?.reset();
  }

  async function send(submit: boolean) {
    const checked = validate();
    if (!checked) return;
    const token = draftToken;
    if ((!token || submit) && !captcha) return;
    setPhase({ name: "editing", busy: submit ? "submit" : "draft", notice: "none" });
    idempotencyKey.current ??= crypto.randomUUID();
    const write = { captchaToken: captcha ?? "", idempotencyKey: idempotencyKey.current };
    try {
      if (!token) {
        const issued = await api().createApplication(
          { ...checked.body, campaign_id: chosen, submit },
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
        setPhase({ name: "editing", busy: "none", notice: "saved" });
        return;
      }
      const saved = await api().patchApplication(token, checked.body);
      if (!submit) {
        setPhase({ name: "editing", busy: "none", notice: "saved" });
        return;
      }
      await api().submitApplication(token, write);
      idempotencyKey.current = null;
      clearApplicationToken(tenantSlug);
      setPhase({ name: "done", applicationNo: saved.application_no, token });
    } catch (error) {
      fail(error);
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
  if (campaigns.length === 0) return <p>{copy.noCampaigns}</p>;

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
      {!campaignId && campaigns.length > 1 ? (
        <FieldShell id="apply-campaign" label={copy.campaign}>
          {(aria) => (
            <SelectControl
              id="apply-campaign"
              value={chosen}
              placeholder={copy.chooseCampaign}
              options={campaigns.map((item) => ({ value: item.id, label: item.name }))}
              onChange={setChosen}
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
