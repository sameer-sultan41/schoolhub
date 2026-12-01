"use client";

import { useTranslations } from "next-intl";
import { Alert, Skeleton } from "@schoolhub/ui";

import { FilterSelect } from "@/components/filter-select";
import { LoadErrorCard } from "@/components/load-error-card";
import { AudienceFields } from "@/features/communication/audience/audience-fields";

import type { BroadcastFormValues } from "./broadcast-form-schema";
import type { BroadcastCampuses } from "./use-broadcast-campuses";

export interface AudienceStepProps {
  values: BroadcastFormValues;
  onChange: (patch: Partial<BroadcastFormValues>) => void;
  /** The campuses this sender may target (`useBroadcastCampuses`). */
  campuses: BroadcastCampuses;
  /** The campus, class and section pickers' failed rule, already translated. */
  errors: { campus_id?: string; class_ids?: string; section_ids?: string };
}

interface CampusPickerProps {
  campuses: BroadcastCampuses;
  value: string;
  onChange: (campusId: string) => void;
  error: string | undefined;
}

/** The campus picker: any campus (or all) for an unrestricted sender, one of their own for a
 * campus-restricted one, and a notice for a sender whose scope reaches no campus. */
function CampusPicker({ campuses, value, onChange, error }: CampusPickerProps) {
  const t = useTranslations("communication.broadcast.audience");

  if (campuses.status === "pending") return <Skeleton className="h-9 w-full sm:w-40" />;
  if (campuses.status === "error") {
    return <LoadErrorCard message={t("scopeFailed")} onRetry={campuses.retry} />;
  }
  if (campuses.reachesNoCampus) return <Alert variant="warning">{t("noCampus")}</Alert>;
  return (
    <div className="space-y-2">
      <FilterSelect
        label={t("campus")}
        allLabel={campuses.requireCampus ? undefined : t("allCampuses")}
        value={value}
        onChange={onChange}
        options={campuses.options}
      />
      {error && <Alert variant="destructive">{error}</Alert>}
    </div>
  );
}

/** Step 1: who the broadcast goes to (the shared audience pickers) and on which campus. */
export function AudienceStep({ values, onChange, campuses, errors }: AudienceStepProps) {
  const t = useTranslations("communication.broadcast.audience");

  return (
    <div className="space-y-5">
      <AudienceFields
        values={values}
        onChange={onChange}
        errors={{ class_ids: errors.class_ids, section_ids: errors.section_ids }}
        idPrefix="broadcast"
        typeLabel={(type) => t(`types.${type}`)}
      />
      <CampusPicker
        campuses={campuses}
        value={values.campus_id}
        onChange={(campusId) => {
          onChange({ campus_id: campusId });
        }}
        error={errors.campus_id}
      />
    </div>
  );
}
