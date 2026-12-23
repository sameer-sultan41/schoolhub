"use client";

import { useId, useState } from "react";
import { useTranslations } from "next-intl";
import { Alert, Button, Label, Textarea } from "@schoolhub/ui";
import { Sparkles } from "lucide-react";

import { AiLabel } from "@/components/ai-label";
import { ResponsiveAlertDialog } from "@/components/responsive-alert-dialog";
import { CERTIFICATE_AI_INSTRUCTIONS_MAX } from "@/services/modules/certificates/certificates-constant";
import type { TemplateForm } from "./template-form";
import type { AiDraft } from "./use-ai-draft";

/**
 * Drafts the wording from a short instruction. The draft goes into the form, labelled, for the
 * user to check and save themselves; wording already there is replaced only once they agree.
 */
export function AiDraftPanel({ form, aiDraft }: { form: TemplateForm; aiDraft: AiDraft }) {
  const t = useTranslations("certificates.templates.ai");
  const id = useId();
  const [instructions, setInstructions] = useState("");
  const [isConfirming, setIsConfirming] = useState(false);
  const hintId = `${id}-hint`;
  const request = instructions.trim();

  if (aiDraft.isOff) {
    return aiDraft.wasRefusedAsOff ? (
      <Alert variant="info" appearance="light">
        {t("off")}
      </Alert>
    ) : null;
  }

  function start() {
    if (form.getValues("body_html").trim() === "") void aiDraft.draft(request);
    else setIsConfirming(true);
  }

  return (
    <div role="group" aria-label={t("title")} className="space-y-2">
      <Label htmlFor={id}>{t("instructions")}</Label>
      <Textarea
        id={id}
        dir="auto"
        rows={3}
        value={instructions}
        maxLength={CERTIFICATE_AI_INSTRUCTIONS_MAX}
        aria-describedby={hintId}
        onChange={(event) => {
          setInstructions(event.target.value);
        }}
      />
      <p id={hintId} className="text-sm text-muted-foreground">
        {t("instructionsHint")}
      </p>
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={request === ""}
        isLoading={aiDraft.isDrafting}
        loadingLabel={t("drafting")}
        onClick={start}
      >
        <Sparkles aria-hidden="true" />
        {t("title")}
      </Button>
      {aiDraft.errorMessage && <Alert variant="destructive">{aiDraft.errorMessage}</Alert>}
      <div role="status" className="space-y-2">
        {aiDraft.isDrafted && (
          <div className="flex flex-wrap items-center gap-2">
            <AiLabel>{t("label")}</AiLabel>
            <span className="text-sm text-muted-foreground">{t("check")}</span>
          </div>
        )}
        {aiDraft.budgetWarning && <Alert variant="warning">{t("budgetWarning")}</Alert>}
      </div>
      <ResponsiveAlertDialog
        open={isConfirming}
        onOpenChange={setIsConfirming}
        title={t("replaceTitle")}
        description={t("replaceDescription")}
        confirmLabel={t("replaceConfirm")}
        isPending={false}
        onConfirm={() => {
          setIsConfirming(false);
          void aiDraft.draft(request);
        }}
      />
    </div>
  );
}
