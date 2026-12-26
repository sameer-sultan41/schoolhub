"use client";

import type { UseQueryResult } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { Alert, AlertDescription, Button } from "@schoolhub/ui";

export interface ChangedRecordNoteProps {
  /** The latest version is not in yet. */
  isReading: boolean;
  /** The read of the record. */
  query: Pick<UseQueryResult, "fetchStatus" | "isError" | "isFetching" | "refetch">;
  /** What to check, once the latest version shows. */
  message: string;
}

/** What a dialog says after the server refused it because its record had changed. */
export function ChangedRecordNote({ isReading, query, message }: ChangedRecordNoteProps) {
  const t = useTranslations("inventory.form.changed");
  const tCommon = useTranslations("common");
  const hasFailed = isReading && query.isError && !query.isFetching;

  return (
    <Alert variant="warning" appearance="light">
      <AlertDescription className="space-y-2">
        <p>{hasFailed ? t("readFailed") : isReading ? t("reading") : message}</p>
        {hasFailed && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              void query.refetch();
            }}
          >
            {tCommon("retry")}
          </Button>
        )}
      </AlertDescription>
    </Alert>
  );
}
