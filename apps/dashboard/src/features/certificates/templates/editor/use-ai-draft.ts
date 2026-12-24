"use client";

import { useState } from "react";
import { skipToken, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";

import { useSubmitGuard } from "@/hooks/use-submit-guard";
import { foldUnknownFieldErrors, NON_FIELD, resolveErrorMessage } from "@/lib/error-message";
import { isModuleDisabled } from "@/lib/is-module-disabled";
import { queryKeys } from "@/lib/query-client";
import { Services } from "@/services";
import {
  CERTIFICATE_AI_DRAFT_OFF_RESOURCE,
  CERTIFICATES_QUERY_MODULE,
} from "@/services/modules/certificates/certificates-constant";
import { mergeFieldsWithDraft } from "@/services/modules/certificates/certificates-helper";
import type { TemplateForm } from "./template-form";

const offQueryKey = queryKeys.list(CERTIFICATES_QUERY_MODULE, CERTIFICATE_AI_DRAFT_OFF_RESOURCE);

/**
 * Drafting the wording with AI: fills the form's body and merge fields and saves nothing. No
 * endpoint tells the dashboard a feature flag, so the first refusal is what shows the school has
 * it off; that is kept in the query cache and the control isn't offered again.
 * `filledAt` is the `updated_at` of the template the form was last filled from.
 */
export function useAiDraft(form: TemplateForm, filledAt: string | undefined) {
  const t = useTranslations("certificates.templates.ai");
  const tErrors = useTranslations("errors");
  const queryClient = useQueryClient();
  const { guard } = useSubmitGuard();
  const [draftedOn, setDraftedOn] = useState<{ filledAt: string | undefined } | null>(null);
  const { isDirty } = form.formState;
  const off = useQuery<boolean>({ queryKey: offQueryKey, queryFn: skipToken, gcTime: Infinity });

  const mutation = useMutation({
    mutationFn: (instructions: string) => {
      const { category, subject_type, locale } = form.getValues();
      return Services.certificates.draftTemplateWithAi({
        category,
        subject_type,
        locale,
        instructions,
      });
    },
    onSuccess: ({ draft }) => {
      const fields = mergeFieldsWithDraft(form.getValues("merge_fields"), draft);
      form.setValue("body_html", draft.body_html, { shouldDirty: true });
      form.setValue("merge_fields", fields, { shouldDirty: true });
      form.clearErrors(["body_html", "merge_fields"]);
      setDraftedOn({ filledAt });
    },
    onError: (error) => {
      if (isModuleDisabled(error)) queryClient.setQueryData(offQueryKey, true);
    },
  });

  const wasRefusedAsOff = isModuleDisabled(mutation.error);
  // Once saved, the wording is the school's own: somebody checked it. A save or a load fills the
  // form again, so later typing doesn't bring the label back.
  const isDrafted = draftedOn !== null && draftedOn.filledAt === filledAt && isDirty;
  return {
    /** The school has AI drafting switched off. */
    isOff: off.data === true || wasRefusedAsOff,
    /** This editor is where that was found out, so it says so. */
    wasRefusedAsOff,
    /** The unsaved wording came from the AI provider. */
    isDrafted,
    isDrafting: mutation.isPending,
    budgetWarning: isDrafted && mutation.data?.budgetWarning === true,
    errorMessage:
      mutation.error && !wasRefusedAsOff
        ? resolveErrorMessage(
            foldUnknownFieldErrors(mutation.error),
            tErrors,
            t("failed"),
            NON_FIELD,
          )
        : null,
    draft: (instructions: string) =>
      guard(async () => {
        // The mutation keeps its own error; the panel shows it.
        await mutation.mutateAsync(instructions).catch(() => undefined);
      }),
    /** The wording was replaced by something else, so it is no longer the AI's. */
    forgetDraft: () => {
      setDraftedOn(null);
    },
  };
}

export type AiDraft = ReturnType<typeof useAiDraft>;
