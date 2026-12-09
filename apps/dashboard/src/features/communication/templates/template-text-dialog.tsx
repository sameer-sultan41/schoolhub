"use client";

import { useTranslations } from "next-intl";

import {
  ResponsiveDialog,
  ResponsiveDialogBody,
  ResponsiveDialogContent,
  ResponsiveDialogHeader,
  ResponsiveDialogTitle,
} from "@/components/responsive-dialog";

import type { TemplateCatalogRow } from "./template-catalog-row";
import { TemplateVariables } from "./template-variables";

export interface TemplateTextDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  row: TemplateCatalogRow;
}

function TemplateText({
  title,
  subject,
  body,
}: {
  title: string;
  subject: string | null | undefined;
  body: string;
}) {
  return (
    <section className="flex flex-col gap-2 rounded-md border border-border p-3">
      <h3 className="text-xs font-medium text-muted-foreground">{title}</h3>
      {subject && <p className="text-sm font-semibold text-foreground">{subject}</p>}
      <p className="text-sm whitespace-pre-wrap text-foreground">{body}</p>
    </section>
  );
}

/**
 * One template's text, read-only: the platform default and, when there is one, the school's own
 * override. Open to every `communication.template.view` holder.
 *
 * Mounting contract: the caller mounts this only while it is open.
 */
export function TemplateTextDialog({ open, onOpenChange, row }: TemplateTextDialogProps) {
  const t = useTranslations("communication.templates");
  const tCommon = useTranslations("common");
  const { platform, override } = row;

  return (
    <ResponsiveDialog open={open} onOpenChange={onOpenChange}>
      <ResponsiveDialogContent closeLabel={tCommon("close")} className="sm:max-w-lg">
        <ResponsiveDialogHeader>
          <ResponsiveDialogTitle>{platform.description || platform.code}</ResponsiveDialogTitle>
        </ResponsiveDialogHeader>
        <ResponsiveDialogBody className="flex flex-col gap-3 pb-6">
          {override && (
            <TemplateText
              title={t(override.is_active ? "text.override" : "text.inactiveOverride")}
              subject={override.subject}
              body={override.body}
            />
          )}
          <TemplateText title={t("text.default")} subject={platform.subject} body={platform.body} />
          <TemplateVariables variables={platform.variables} />
        </ResponsiveDialogBody>
      </ResponsiveDialogContent>
    </ResponsiveDialog>
  );
}
