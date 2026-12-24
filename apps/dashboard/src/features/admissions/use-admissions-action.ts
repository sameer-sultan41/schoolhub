"use client";

import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { useConfirmAction } from "@/hooks/use-confirm-action";
import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { ADMISSIONS_QUERY_MODULE } from "@/services/shared/admissions";

interface AdmissionsActionOptions {
  run: () => Promise<unknown>;
  /** Already translated: the toast on success. */
  successMessage: string;
  onDone: () => void;
}

/** `useConfirmAction` for an Admissions write with no form: it refreshes every admissions read
 * (a decision moves a campaign's seats, an interview an application's status) and toasts. */
export function useAdmissionsAction({ run, successMessage, onDone }: AdmissionsActionOptions) {
  const tCommon = useTranslations("common");
  const invalidateAdmissions = useInvalidateModule(ADMISSIONS_QUERY_MODULE);
  return useConfirmAction({
    mutationFn: run,
    onSuccess: () => {
      invalidateAdmissions();
      toast.success(successMessage);
      onDone();
    },
    fallbackMessage: tCommon("submitFailed"),
  });
}
