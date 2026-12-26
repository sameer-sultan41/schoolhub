"use client";

import { useLocale, useTranslations } from "next-intl";
import { Card, CardContent, CardHeader, CardTitle } from "@schoolhub/ui";

import { useClasses } from "@/hooks/use-reference-data";
import { EMPTY_VALUE } from "@/lib/constants";
import { formatDate } from "@/lib/helpers";
import type { AdmissionCampaignRecord, ApplicationRecord } from "@/services";
import { readFormSchemaFields } from "@/services/modules/admissions/applications/applications-helper";

function Row({ label, value }: { label: string; value?: string }) {
  return (
    <div className="space-y-0.5">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="text-sm font-medium">{value || EMPTY_VALUE}</dd>
    </div>
  );
}

function formatAnswer(value: unknown, yesNo: { yes: string; no: string }): string {
  if (value === undefined || value === null) return "";
  if (typeof value === "string") return value;
  if (typeof value === "boolean") return value ? yesNo.yes : yesNo.no;
  if (typeof value === "number") return String(value);
  return JSON.stringify(value);
}

export interface ApplicationOverviewTabProps {
  application: ApplicationRecord;
  campaign?: AdmissionCampaignRecord;
}

/** The applicant, the guardian and the answers to the campaign's form. */
export function ApplicationOverviewTab({ application, campaign }: ApplicationOverviewTabProps) {
  const t = useTranslations("admissions.applications");
  const yesNo = { yes: t("form.yes"), no: t("form.no") };
  const locale = useLocale();
  const classes = useClasses();
  const className = classes.data?.find((item) => item.id === application.class_id)?.name;
  const answers: Record<string, unknown> = (application.form_data ?? {}) as Record<string, unknown>;
  const fields = campaign ? readFormSchemaFields(campaign.form_schema) : [];

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card>
        <CardHeader>
          <CardTitle>{t("overview.applicant")}</CardTitle>
        </CardHeader>
        <CardContent>
          <dl className="grid grid-cols-2 gap-x-3 gap-y-4">
            <Row label={t("fields.applicant_name")} value={application.applicant_name} />
            <Row
              label={t("fields.applicant_dob")}
              value={application.applicant_dob ? formatDate(application.applicant_dob, locale) : ""}
            />
            <Row
              label={t("overview.gender")}
              value={
                application.applicant_gender ? t(`gender.${application.applicant_gender}`) : ""
              }
            />
            <Row label={t("fields.class_id")} value={className ?? ""} />
            <Row label={t("overview.campaign")} value={campaign?.name ?? ""} />
          </dl>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>{t("overview.guardian")}</CardTitle>
        </CardHeader>
        <CardContent>
          <dl className="grid grid-cols-2 gap-x-3 gap-y-4">
            <Row label={t("fields.guardian_name")} value={application.guardian_name} />
            <Row label={t("fields.guardian_phone")} value={application.guardian_phone} />
            <Row label={t("overview.guardianEmail")} value={application.guardian_email} />
          </dl>
        </CardContent>
      </Card>
      {fields.length > 0 && (
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>{t("overview.answers")}</CardTitle>
          </CardHeader>
          <CardContent>
            <dl className="grid grid-cols-2 gap-x-3 gap-y-4 lg:grid-cols-3">
              {fields.map((field) => (
                <Row
                  key={field.key}
                  label={field.label}
                  value={formatAnswer(answers[field.key], yesNo)}
                />
              ))}
            </dl>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
