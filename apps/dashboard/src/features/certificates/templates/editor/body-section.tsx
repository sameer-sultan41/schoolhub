"use client";

import { useRef } from "react";
import { useTranslations } from "next-intl";
import {
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
  Textarea,
} from "@schoolhub/ui";
import { useWatch } from "react-hook-form";

import type { CertificateMergeField } from "@/services";
import { CERTIFICATE_TEMPLATE_LIMITS } from "@/services/modules/certificates/certificates-constant";
import {
  fieldsForSubject,
  isManualField,
  placeholderFor,
  toRecordField,
} from "@/services/modules/certificates/certificates-helper";
import type { CertificateMergeFieldValue } from "@/services/modules/certificates/certificates.schema";
import { MergeFieldPicker } from "./merge-field-picker";
import type { TemplateSectionProps } from "./template-form";

interface BodySectionProps extends TemplateSectionProps {
  catalogue: readonly CertificateMergeField[];
  catalogueFailed: boolean;
}

/** The certificate's wording, as HTML. A picked merge field goes in at the cursor, and a record
 * field is declared on the template at the same time. */
export function BodySection({ form, editable, catalogue, catalogueFailed }: BodySectionProps) {
  const t = useTranslations("certificates.templates");
  const [subject, declared] = useWatch({
    control: form.control,
    name: ["subject_type", "merge_fields"],
  });
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  // Until the wording has had focus its cursor means nothing, so a field goes at the end.
  const hasHadFocusRef = useRef(false);
  const cursorRef = useRef<number | null>(null);

  function insert(field: CertificateMergeFieldValue) {
    const body = form.getValues("body_html");
    const textarea = hasHadFocusRef.current ? textareaRef.current : null;
    const start = textarea?.selectionStart ?? body.length;
    const end = textarea?.selectionEnd ?? body.length;
    const placeholder = placeholderFor(field.key);
    form.setValue("body_html", body.slice(0, start) + placeholder + body.slice(end), {
      shouldDirty: true,
    });
    cursorRef.current = start + placeholder.length;

    const current = form.getValues("merge_fields");
    if (current.some((known) => known.key === field.key)) return;
    form.setValue("merge_fields", [...current, field], { shouldDirty: true });
  }

  function restoreCursor() {
    const textarea = textareaRef.current;
    textarea?.focus();
    if (cursorRef.current === null) return;
    textarea?.setSelectionRange(cursorRef.current, cursorRef.current);
    cursorRef.current = null;
  }

  return (
    <FormField
      control={form.control}
      name="body_html"
      render={({ field }) => (
        <FormItem>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <FormLabel>{t("fields.body")}</FormLabel>
            {editable && (
              <MergeFieldPicker
                recordFields={fieldsForSubject(catalogue, subject).map(toRecordField)}
                manualFields={declared.filter((known) => isManualField(known.key))}
                onPick={insert}
                onClosed={restoreCursor}
              />
            )}
          </div>
          <FormControl>
            <Textarea
              {...field}
              ref={(element) => {
                field.ref(element);
                textareaRef.current = element;
              }}
              onFocus={() => {
                hasHadFocusRef.current = true;
              }}
              dir="auto"
              rows={14}
              spellCheck={false}
              maxLength={CERTIFICATE_TEMPLATE_LIMITS.body}
              className="font-mono"
            />
          </FormControl>
          <FormDescription>{t("fields.bodyHint")}</FormDescription>
          {catalogueFailed && (
            <p role="alert" className="text-sm text-destructive">
              {t("picker.loadFailed")}
            </p>
          )}
          <FormMessage />
        </FormItem>
      )}
    />
  );
}
