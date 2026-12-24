"use client";

import { useTranslations } from "next-intl";

import { DateRangeInputs } from "@/components/date-range-inputs";
import { FilterSelect } from "@/components/filter-select";
import { enumLabel } from "@/lib/enum-label";
import type { ErrorCodeTranslator } from "@/lib/error-message";
import type { AdmissionReportFormValues, AdmissionReportKindFields } from "@/services";
import { ENQUIRY_SOURCES } from "@/services/modules/admissions/enquiries/enquiries-constant";
import { ADMISSION_REPORT_KINDS } from "@/services/modules/admissions/reports/reports-constant";
import {
  APPLICATION_STATUS_STYLE,
  ENQUIRY_SOURCE_LABEL_KEY,
  LEAD_STAGE_STYLE,
} from "@/features/admissions/admissions-labels";
import { REPORT_KIND_LABEL_KEY } from "./report-labels";

type NamedOptions = readonly { id: string; name: string }[];

export interface ReportFormProps {
  values: AdmissionReportFormValues;
  /** `null` while the form's kind is not one the screen knows (an old link). */
  fields: AdmissionReportKindFields | null;
  /** Each picker's options, or `null` when the viewer may not read that list: no picker then. */
  campaigns: NamedOptions | null;
  sessions: NamedOptions | null;
  campuses: NamedOptions | null;
  classes: NamedOptions | null;
  onChange: (updates: Partial<AdmissionReportFormValues>) => void;
}

/** Labelled options from an exhaustive label record, in its key order. */
function labelledOptions(
  t: ErrorCodeTranslator,
  labels: Readonly<Record<string, string>>,
): NamedOptions {
  return Object.keys(labels).map((id) => ({ id, name: enumLabel(t, labels, id) }));
}

/**
 * The report's options: which report, its dates, its source, its lead stage or application
 * status, and campaign, session, campus and class. Only the inputs the kind takes are shown.
 * Every value lives in the URL and the report on screen follows it.
 */
export function ReportForm({
  values,
  fields,
  campaigns,
  sessions,
  campuses,
  classes,
  onChange,
}: ReportFormProps) {
  const t = useTranslations("admissions");
  const kindOptions = ADMISSION_REPORT_KINDS.map((kind) => ({
    id: kind,
    name: enumLabel(t, REPORT_KIND_LABEL_KEY, kind),
  }));
  const stageLabels =
    fields?.stage === "lead" ? LEAD_STAGE_STYLE.labels : APPLICATION_STATUS_STYLE.labels;
  const sourceOptions = ENQUIRY_SOURCES.map((source) => ({
    id: source,
    name: enumLabel(t, ENQUIRY_SOURCE_LABEL_KEY, source),
  }));

  return (
    <form
      aria-label={t("reports.form.label")}
      className="flex flex-wrap items-end gap-2.5"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
      }}
    >
      <FilterSelect
        label={t("reports.form.kind")}
        value={values.kind}
        options={kindOptions}
        onChange={(kind) => {
          onChange({ kind });
        }}
      />
      {fields?.dates && (
        <DateRangeInputs
          from={values.from}
          to={values.to}
          fromLabel={t("reports.form.from")}
          toLabel={t("reports.form.to")}
          onChange={onChange}
        />
      )}
      {campaigns !== null && (
        <FilterSelect
          label={t("reports.form.campaign")}
          allLabel={t("reports.form.allCampaigns")}
          value={values.campaign}
          options={campaigns}
          onChange={(campaign) => {
            onChange({ campaign });
          }}
        />
      )}
      {fields?.source && (
        <FilterSelect
          label={t("reports.form.source")}
          allLabel={t("reports.form.allSources")}
          value={values.source}
          options={sourceOptions}
          onChange={(source) => {
            onChange({ source });
          }}
        />
      )}
      {fields?.stage && (
        <FilterSelect
          label={t(fields.stage === "lead" ? "reports.form.stage" : "reports.form.status")}
          allLabel={t(
            fields.stage === "lead" ? "reports.form.allStages" : "reports.form.allStatuses",
          )}
          value={values.stage}
          options={labelledOptions(t, stageLabels)}
          onChange={(stage) => {
            onChange({ stage });
          }}
        />
      )}
      {sessions !== null && (
        <FilterSelect
          label={t("reports.form.session")}
          allLabel={t("reports.form.allSessions")}
          value={values.session}
          options={sessions}
          onChange={(session) => {
            onChange({ session });
          }}
        />
      )}
      {campuses !== null && (
        <FilterSelect
          label={t("reports.form.campus")}
          allLabel={t("reports.form.allCampuses")}
          value={values.campus}
          options={campuses}
          onChange={(campus) => {
            onChange({ campus });
          }}
        />
      )}
      {classes !== null && (
        <FilterSelect
          label={t("reports.form.class")}
          allLabel={t("reports.form.allClasses")}
          value={values.class}
          options={classes}
          onChange={(classId) => {
            onChange({ class: classId });
          }}
        />
      )}
    </form>
  );
}
