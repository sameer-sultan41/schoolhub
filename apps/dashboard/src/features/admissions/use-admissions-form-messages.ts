"use client";

import { useMemo } from "react";
import { useTranslations } from "next-intl";

/** The translated messages the enquiry and lead forms' schemas take (`EnquiryFormMessages`,
 * `LeadFormMessages`), plus the submit fallback; stable while the locale is. */
export function useAdmissionsFormMessages() {
  const t = useTranslations("admissions");
  const tCommon = useTranslations("common");
  return useMemo(
    () => ({
      required: tCommon("requiredField"),
      tooLong: t("formErrors.tooLong"),
      emailInvalid: t("formErrors.emailInvalid"),
      scoreInvalid: t("interviews.record.scoreInvalid"),
      lostReasonRequired: t("leads.stage.lostReasonRequired"),
      submitFailed: tCommon("submitFailed"),
    }),
    [t, tCommon],
  );
}
