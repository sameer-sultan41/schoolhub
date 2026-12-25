"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";

import { FilterSelect } from "@/components/filter-select";
import { StaffAccountPicker, type PickedStaffAccount } from "@/components/staff-account-picker";
import { RemovableChip } from "@/features/communication/messages/removable-chip";
import { useCategoryLabel } from "@/features/certificates/templates/template-labels";
import { useCurrentUser } from "@/hooks/use-current-user";
import { useClasses, useSections } from "@/hooks/use-reference-data";
import { hasPermission } from "@/lib/permissions";
import type { CertificateReportFormValues } from "@/services";
import { CERTIFICATE_CATEGORIES } from "@/services/modules/certificates/certificates-constant";

export interface IssuanceFiltersProps {
  values: CertificateReportFormValues;
  onChange: (updates: Partial<CertificateReportFormValues>) => void;
}

/** What narrows the issuance report. Each list is read, and its filter shown, only for a holder of
 * that list's own view key. A filter a link sets without its control shows as a chip. */
export function IssuanceFilters({ values, onChange }: IssuanceFiltersProps) {
  const t = useTranslations("certificates.reports.form");
  const categoryLabel = useCategoryLabel();
  const { data: user } = useCurrentUser();
  const canReadClasses = hasPermission(user, "school.class.view");
  const canReadSections = canReadClasses && hasPermission(user, "school.section.view");
  const canReadStaff = hasPermission(user, "staff.staff.view");
  const classes = useClasses({ enabled: canReadClasses });
  const sections = useSections(canReadSections ? values.class : "");
  // The section list is off until a class is chosen, so a section alone needs its chip too.
  const withoutControl = [
    { key: "class", isShown: canReadClasses, cleared: { class: "", section: "" } },
    { key: "section", isShown: canReadSections && values.class !== "", cleared: { section: "" } },
    { key: "issued_by", isShown: canReadStaff, cleared: { issued_by: "" } },
  ] as const;

  return (
    <>
      <FilterSelect
        label={t("category")}
        allLabel={t("allCategories")}
        value={values.type}
        options={CERTIFICATE_CATEGORIES.map((id) => ({ id, name: categoryLabel(id) }))}
        onChange={(type) => {
          onChange({ type });
        }}
      />
      {canReadClasses && (
        <FilterSelect
          label={t("class")}
          allLabel={t("allClasses")}
          value={values.class}
          options={classes.data ?? []}
          onChange={(classId) => {
            onChange({ class: classId, section: "" });
          }}
        />
      )}
      {canReadSections && (
        <FilterSelect
          label={t("section")}
          allLabel={t("allSections")}
          value={values.section}
          options={sections.data ?? []}
          disabled={values.class === ""}
          onChange={(section) => {
            onChange({ section });
          }}
        />
      )}
      {canReadStaff && (
        <IssuerPicker
          userId={values.issued_by}
          onChange={(issuedBy) => {
            onChange({ issued_by: issuedBy });
          }}
        />
      )}
      {withoutControl.map(
        ({ key, isShown, cleared }) =>
          !isShown &&
          values[key] !== "" && (
            <RemovableChip
              key={key}
              label={t(`applied.${key}`)}
              onRemove={() => {
                onChange(cleared);
              }}
            />
          ),
      )}
    </>
  );
}

/** Who issued. The URL holds only the user id, so a link opened afresh can't say the name. */
function IssuerPicker({
  userId,
  onChange,
}: {
  userId: string;
  onChange: (userId: string) => void;
}) {
  const t = useTranslations("certificates.reports.form");
  const [picked, setPicked] = useState<PickedStaffAccount | null>(null);
  const name = picked?.userId === userId ? picked.name : t("issuerPicked");

  return (
    <div className="w-full sm:w-48">
      <StaffAccountPicker
        value={userId === "" ? null : { userId, name }}
        labels={{
          choose: t("issuer"),
          search: t("searchIssuer"),
          searchFailed: t("issuerSearchFailed"),
        }}
        onChange={(account) => {
          setPicked(account);
          onChange(account?.userId ?? "");
        }}
      />
    </div>
  );
}
