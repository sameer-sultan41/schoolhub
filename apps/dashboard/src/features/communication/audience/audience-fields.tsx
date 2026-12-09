"use client";

import { useTranslations } from "next-intl";
import { Alert, Checkbox, Label, RadioGroup, RadioGroupItem } from "@schoolhub/ui";

import { FilterSelect } from "@/components/filter-select";
import { useActiveSections, useClasses, useSections } from "@/hooks/use-reference-data";

import {
  AUDIENCE_TYPES,
  type AudienceFormValues,
  type AudiencePatch,
  type AudienceType,
} from "./audience-schema";

export interface AudienceFieldsProps {
  values: AudienceFormValues;
  onChange: (patch: AudiencePatch) => void;
  /** Each picker's failed rule, already translated. */
  errors: { audience_type?: string; class_ids?: string; section_ids?: string };
  /** Prefixes the inputs' ids, so two forms on one page never share one. */
  idPrefix: string;
  /** A type's label; defaults to the shared wording, which names who is reached. */
  typeLabel?: (type: AudienceType) => string;
  /** `school.class.view`: the class and section lists are read only with it (L55). */
  canReadClasses?: boolean;
}

interface ChecklistProps {
  legend: string;
  idPrefix: string;
  options: readonly { id: string; name: string }[];
  selected: readonly string[];
  onChange: (ids: string[]) => void;
}

function Checklist({ legend, idPrefix, options, selected, onChange }: ChecklistProps) {
  return (
    <fieldset className="space-y-2">
      <legend className="mb-2 text-sm font-medium text-foreground">{legend}</legend>
      {options.map((option) => (
        <div key={option.id} className="flex items-center gap-2">
          <Checkbox
            id={`${idPrefix}-${option.id}`}
            checked={selected.includes(option.id)}
            onCheckedChange={(checked) => {
              onChange(
                checked === true
                  ? [...selected, option.id]
                  : selected.filter((id) => id !== option.id),
              );
            }}
          />
          <Label htmlFor={`${idPrefix}-${option.id}`}>{option.name}</Label>
        </div>
      ))}
    </fieldset>
  );
}

/**
 * The class a saved section audience was picked from: the class of the first active section it
 * names, from one read of every active section. Asked only while that class is unknown (an
 * edit's prefill).
 */
function useRecoveredSectionClass(sectionIds: readonly string[], enabled: boolean): string {
  const sections = useActiveSections({ enabled });
  if (!enabled) return "";
  const found = (sections.data ?? []).find((section) => sectionIds.includes(section.id));
  return found?.class_id ?? "";
}

/**
 * Who a Communication message goes to: the audience type, then the classes, or a class and its
 * sections. The broadcast wizard, the announcement form and the notice form all render it; each
 * keeps its own campus picker, since only some of them have one.
 */
export function AudienceFields({
  values,
  onChange,
  errors,
  idPrefix,
  typeLabel,
  canReadClasses = true,
}: AudienceFieldsProps) {
  const t = useTranslations("communication.audience");
  const classes = useClasses({ isActive: true, enabled: canReadClasses });
  const isClass = values.audience_type === "class";
  const isSection = values.audience_type === "section";
  const recovering =
    canReadClasses && isSection && values.section_class_id === "" && values.section_ids.length > 0;
  const recoveredClassId = useRecoveredSectionClass(values.section_ids, recovering);
  // A saved class that is no longer active has no checkbox; a change leaves it out.
  const activeIds = classes.data
    ? new Set(classes.data.map((schoolClass) => schoolClass.id))
    : undefined;
  const droppedClasses = activeIds ? values.class_ids.filter((id) => !activeIds.has(id)).length : 0;
  const sectionClassId = values.section_class_id || recoveredClassId;
  const sections = useSections(sectionClassId, { isActive: true });
  const label = typeLabel ?? ((type: AudienceType) => t(`types.${type}`));

  return (
    <div className="space-y-5">
      <RadioGroup
        aria-label={t("label")}
        value={values.audience_type}
        onValueChange={(next) => {
          const picked = AUDIENCE_TYPES.find((type) => type === next);
          if (picked) onChange({ audience_type: picked });
        }}
      >
        {AUDIENCE_TYPES.map((type) => (
          <div key={type} className="flex items-center gap-2">
            <RadioGroupItem id={`${idPrefix}-audience-${type}`} value={type} />
            <Label htmlFor={`${idPrefix}-audience-${type}`}>{label(type)}</Label>
          </div>
        ))}
      </RadioGroup>
      {errors.audience_type && <Alert variant="destructive">{errors.audience_type}</Alert>}

      {isClass && (
        <Checklist
          legend={t("classes")}
          idPrefix={idPrefix}
          options={classes.data ?? []}
          selected={values.class_ids}
          onChange={(ids) => {
            onChange({ class_ids: activeIds ? ids.filter((id) => activeIds.has(id)) : ids });
          }}
        />
      )}
      {isClass && droppedClasses > 0 && (
        <p className="text-sm text-muted-foreground">
          {t("classesDropped", { count: droppedClasses })}
        </p>
      )}
      {isClass && errors.class_ids && <Alert variant="destructive">{errors.class_ids}</Alert>}

      {isSection && (
        <div className="space-y-4">
          <FilterSelect
            label={t("classForSections")}
            value={sectionClassId}
            onChange={(classId) => {
              onChange({ section_class_id: classId, section_ids: [] });
            }}
            options={classes.data ?? []}
          />
          {sectionClassId === "" && values.section_ids.length > 0 && (
            <p className="text-sm text-muted-foreground">
              {t("sectionsKept", { count: values.section_ids.length })}
            </p>
          )}
          {sectionClassId !== "" && (
            <Checklist
              legend={t("sections")}
              idPrefix={idPrefix}
              options={sections.data ?? []}
              selected={values.section_ids}
              onChange={(ids) => {
                onChange({ section_class_id: sectionClassId, section_ids: ids });
              }}
            />
          )}
          {sectionClassId !== "" && sections.isError && (
            <Alert variant="destructive">{t("sectionsFailed")}</Alert>
          )}
        </div>
      )}
      {isSection && errors.section_ids && <Alert variant="destructive">{errors.section_ids}</Alert>}
    </div>
  );
}
