"use client";

import { useTranslations } from "next-intl";
import { Alert, AlertDescription, Button } from "@schoolhub/ui";

import type { FailedReference } from "./use-library-report-references";

const LOAD_ERROR_KEY = {
  campuses: "copies.form.campusesLoadError",
  categories: "categories.optionsLoadError",
  classes: "reports.form.classesLoadError",
} as const;

/** Names the filter lists that could not be read, so none passes for an empty one. */
export function ReportReferencesAlert({ failed }: { failed: readonly FailedReference[] }) {
  const t = useTranslations("library");
  const tCommon = useTranslations("common");
  if (failed.length === 0) return null;

  return (
    <Alert variant="destructive">
      <AlertDescription>
        <div className="flex flex-col items-start gap-2.5">
          {failed.map(({ list }) => (
            <p key={list}>{t(LOAD_ERROR_KEY[list])}</p>
          ))}
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              for (const { retry } of failed) retry();
            }}
          >
            {tCommon("retry")}
          </Button>
        </div>
      </AlertDescription>
    </Alert>
  );
}
