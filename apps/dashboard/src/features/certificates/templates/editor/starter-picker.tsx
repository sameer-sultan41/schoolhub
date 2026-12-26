"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@schoolhub/ui";

import type { CertificateTemplateStarter } from "@/services";
import { applyStarter } from "@/services/modules/certificates/certificates-helper";
import { ReplaceDialog } from "./replace-dialog";
import type { TemplateForm } from "./template-form";
import { useTemplateStarters } from "./use-template-options";

interface StarterPickerProps {
  form: TemplateForm;
  onApplied: () => void;
}

/** The built-in templates a new one can start from; picking one fills the form in,
 * asking first when that would replace something. */
export function StarterPicker({ form, onApplied }: StarterPickerProps) {
  const t = useTranslations("certificates.templates.starters");
  const starters = useTemplateStarters();
  const [waiting, setWaiting] = useState<CertificateTemplateStarter | null>(null);
  const { isDirty } = form.formState;

  function apply(starter: CertificateTemplateStarter) {
    // The empty form stays the comparison, so the filled-in one counts as changed.
    form.reset(applyStarter(form.getValues(), starter), { keepDefaultValues: true });
    onApplied();
  }

  if (starters.isError && !starters.data) {
    return (
      <p role="alert" className="text-sm text-destructive">
        {t("loadFailed")}
      </p>
    );
  }
  return (
    <div role="group" aria-label={t("title")} className="space-y-2">
      <p className="text-sm font-medium">{t("title")}</p>
      <p className="text-sm text-muted-foreground">{t("hint")}</p>
      <div className="flex flex-wrap gap-2">
        {starters.data?.map((starter) => (
          <Button
            key={starter.code}
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              if (isDirty) setWaiting(starter);
              else apply(starter);
            }}
          >
            {starter.name}
          </Button>
        ))}
      </div>
      <ReplaceDialog
        open={waiting !== null}
        title={t("replaceTitle")}
        description={t("replaceDescription")}
        onClose={() => {
          setWaiting(null);
        }}
        onReplace={() => {
          if (waiting) apply(waiting);
        }}
      />
    </div>
  );
}
