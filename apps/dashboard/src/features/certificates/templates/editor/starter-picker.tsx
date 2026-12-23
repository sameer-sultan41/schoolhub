"use client";

import { useTranslations } from "next-intl";
import { Button } from "@schoolhub/ui";

import { applyStarter } from "@/services/modules/certificates/certificates-helper";
import type { TemplateForm } from "./template-form";
import { useTemplateStarters } from "./use-template-options";

interface StarterPickerProps {
  form: TemplateForm;
  onApplied: () => void;
}

/** The built-in templates a new one can start from; picking one fills the form in. */
export function StarterPicker({ form, onApplied }: StarterPickerProps) {
  const t = useTranslations("certificates.templates.starters");
  const starters = useTemplateStarters();

  if (starters.isError) {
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
              // The empty form stays the comparison, so the filled-in one counts as changed.
              form.reset(applyStarter(form.getValues(), starter), { keepDefaultValues: true });
              onApplied();
            }}
          >
            {starter.name}
          </Button>
        ))}
      </div>
    </div>
  );
}
