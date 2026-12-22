"use client";

import { useTranslations } from "next-intl";
import type { UseFormReturn } from "react-hook-form";
import { FormControl, FormField, FormItem, FormLabel, FormMessage, Textarea } from "@schoolhub/ui";

import { FormSelectField } from "@/components/form-select-field";
import { FormTextField } from "@/components/form-text-field";
import { useAcademicSessions, useCampuses } from "@/hooks/use-reference-data";
import { CAMPAIGN_NAME_MAX } from "@/services/modules/admissions/campaigns/campaigns-constant";
import type { CampaignFormValues } from "@/services/modules/admissions/campaigns/campaigns.schema";

/** The Select's stand-in for "every campus", which the form stores as `""`. */
const EVERY_CAMPUS = "__every_campus__";

/** Name, session, campus, dates, seats, fee and description. Every field renders its own
 * `FormMessage`, so a server error the dialog maps onto it shows under it. */
export function CampaignDetailsFields({ form }: { form: UseFormReturn<CampaignFormValues> }) {
  const t = useTranslations("admissions.campaigns");
  const tCommon = useTranslations("common");
  const sessionsQuery = useAcademicSessions();
  const campusesQuery = useCampuses();

  return (
    <>
      <FormTextField form={form} name="name" label={t("form.name")} maxLength={CAMPAIGN_NAME_MAX} />
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <FormSelectField
          form={form}
          name="academic_session_id"
          label={t("form.session")}
          placeholder={sessionsQuery.isPending ? tCommon("loading") : t("form.selectSession")}
          options={sessionsQuery.data ?? []}
        />
        <FormSelectField
          form={form}
          name="campus_id"
          label={t("form.campus")}
          placeholder={t("everyCampus")}
          options={campusesQuery.data ?? []}
          emptyOption={{ value: EVERY_CAMPUS, label: t("everyCampus") }}
        />
        <FormTextField form={form} name="start_date" label={t("form.startDate")} type="date" />
        <FormTextField form={form} name="end_date" label={t("form.endDate")} type="date" />
        <FormTextField
          form={form}
          name="seats_target"
          label={t("form.seatsTarget")}
          description={t("form.seatsTargetHint")}
          inputMode="numeric"
        />
        <FormTextField
          form={form}
          name="application_fee"
          label={t("form.applicationFee")}
          description={t("form.applicationFeeHint")}
          inputMode="decimal"
        />
      </div>
      <FormField
        control={form.control}
        name="description"
        render={({ field }) => (
          <FormItem>
            <FormLabel>{t("form.description")}</FormLabel>
            <FormControl>
              <Textarea rows={3} {...field} />
            </FormControl>
            <FormMessage />
          </FormItem>
        )}
      />
    </>
  );
}
