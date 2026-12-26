"use client";

import { useId } from "react";
import type { UseQueryResult } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import type { UseFormReturn } from "react-hook-form";
import { isOffsetPagination, type Page } from "@schoolhub/types";
import {
  Alert,
  Checkbox,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
  Label,
  Skeleton,
} from "@schoolhub/ui";

import { resolveErrorMessage } from "@/lib/error-message";
import type { StudentRecord } from "@/services";
import type { RideFormValues } from "@/services/modules/transport/assignments/assignments.schema";

export interface BulkStudentsFieldProps {
  form: UseFormReturn<RideFormValues>;
  students: UseQueryResult<Page<StudentRecord>>;
  isClassChosen: boolean;
  /** False when the school has no current session, until one is picked. */
  isSessionChosen: boolean;
}

/** The chosen class's active students, each with a checkbox, and one for all of them. */
export function BulkStudentsField({
  form,
  students,
  isClassChosen,
  isSessionChosen,
}: BulkStudentsFieldProps) {
  const t = useTranslations("transport.bulk");
  const tErrors = useTranslations("errors");
  const labelId = useId();
  const idPrefix = useId();
  const rows = students.data?.items ?? [];
  const pagination = students.data?.pagination;
  const total = pagination && isOffsetPagination(pagination) ? pagination.total_count : rows.length;

  function list(selected: string[], onChange: (ids: string[]) => void) {
    if (!isClassChosen) {
      return <p className="text-sm text-muted-foreground">{t("chooseClass")}</p>;
    }
    if (!isSessionChosen) {
      return <p className="text-sm text-muted-foreground">{t("chooseSession")}</p>;
    }
    if (students.data) {
      if (rows.length === 0) {
        return <p className="text-sm text-muted-foreground">{t("empty")}</p>;
      }
      const isAll = selected.length === rows.length;
      return (
        <>
          <div className="flex items-center gap-2">
            <Checkbox
              id={`${idPrefix}-all`}
              checked={isAll || (selected.length > 0 && "indeterminate")}
              onCheckedChange={() => {
                onChange(isAll ? [] : rows.map((student) => student.id));
              }}
            />
            <Label htmlFor={`${idPrefix}-all`}>{t("selectAll")}</Label>
          </div>
          <ul className="max-h-56 space-y-2 overflow-y-auto rounded-md border border-border p-3">
            {rows.map((student) => {
              const id = `${idPrefix}-${student.id}`;
              return (
                <li key={student.id} className="flex items-center gap-2">
                  <Checkbox
                    id={id}
                    checked={selected.includes(student.id)}
                    onCheckedChange={(checked) => {
                      onChange(
                        checked === true
                          ? [...selected, student.id]
                          : selected.filter((chosen) => chosen !== student.id),
                      );
                    }}
                  />
                  <Label htmlFor={id} variant="secondary">
                    {student.first_name} {student.last_name}{" "}
                    <span className="text-muted-foreground">{student.admission_number}</span>
                  </Label>
                </li>
              );
            })}
          </ul>
          {total > rows.length && (
            <p className="text-sm text-muted-foreground">
              {t("capped", { shown: rows.length, total })}
            </p>
          )}
        </>
      );
    }
    if (students.isError) {
      return (
        <Alert variant="destructive" appearance="light">
          {resolveErrorMessage(students.error, tErrors, t("loadError"))}
        </Alert>
      );
    }
    return (
      <div role="status" aria-busy="true">
        <span className="sr-only">{t("loading")}</span>
        <Skeleton className="h-24 w-full" />
      </div>
    );
  }

  return (
    <FormField
      control={form.control}
      name="student_ids"
      render={({ field }) => (
        <FormItem>
          <div className="flex items-center justify-between gap-3">
            <FormLabel id={labelId}>{t("students")}</FormLabel>
            <span role="status" className="text-sm text-muted-foreground">
              {t("selected", { count: field.value.length })}
            </span>
          </div>
          <FormControl>
            <div role="group" aria-labelledby={labelId} className="space-y-3">
              {list(field.value, field.onChange)}
            </div>
          </FormControl>
          <FormMessage />
        </FormItem>
      )}
    />
  );
}
