"use client";

import { useTranslations } from "next-intl";

import { FilterSelect } from "@/components/filter-select";
import { useCurrentUser } from "@/hooks/use-current-user";
import { useCampuses } from "@/hooks/use-reference-data";
import { hasPermission } from "@/lib/permissions";
import { LookupGate } from "./lookup-gate";
import { withStoredOption } from "./stored-option";

export interface CampusFilterProps {
  value: string;
  onChange: (campusId: string) => void;
}

/** A list's campus filter, or a sentence for a viewer who may not read campuses. A link can hold a
 * campus the viewer cannot look up: it still filters the list, so it stays visible and clearable. */
export function CampusFilter({ value, onChange }: CampusFilterProps) {
  const t = useTranslations("inventory.assets");
  const { data: user } = useCurrentUser();
  const canRead = hasPermission(user, "school.campus.view");
  const campuses = useCampuses({ enabled: canRead });

  const isListMissing =
    campuses.data === undefined && ((user !== undefined && !canRead) || campuses.isError);

  const select = (
    <FilterSelect
      label={t("filters.campus")}
      allLabel={t("filters.campusAll")}
      value={value}
      onChange={onChange}
      options={withStoredOption(campuses.data ?? [], value, t("unavailable"))}
    />
  );

  return (
    <>
      <LookupGate
        canRead={canRead}
        noAccess={t("lookups.campus.noAccess")}
        loadError={t("lookups.campus.loadError")}
        query={campuses}
      >
        {select}
      </LookupGate>
      {isListMissing && value !== "" && select}
    </>
  );
}
