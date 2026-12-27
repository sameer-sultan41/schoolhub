"use client";

import { useId } from "react";
import { useLocale, useTranslations } from "next-intl";
import {
  Alert,
  AlertContent,
  AlertDescription,
  AlertTitle,
  Button,
  Checkbox,
  Label,
} from "@schoolhub/ui";

import { resolveErrorMessage } from "@/lib/error-message";
import { formatDate } from "@/lib/helpers";
import type { UnfinishedWork } from "@/services";
import type { YearEndReadinessState } from "./use-year-end-readiness";

function UnfinishedItem({ item }: { item: UnfinishedWork }) {
  const t = useTranslations("yearEnd");
  const locale = useLocale();
  return (
    <li>
      {t(`unfinished.${item.code}`, {
        count: item.count,
        names: item.names.join(t("nameSeparator")),
        more: item.count - item.names.length,
        date: item.ends_on ? formatDate(item.ends_on, locale) : "",
      })}
    </li>
  );
}

/** What is unfinished, and the tick that says to go ahead anyway. Nothing when all is done. */
export function YearEndReadinessNotice({ readiness }: { readiness: YearEndReadinessState }) {
  const t = useTranslations("yearEnd");
  const tCommon = useTranslations("common");
  const tErrors = useTranslations("errors");
  const checkboxId = useId();

  if (readiness.isLoading) {
    return (
      <p role="status" className="text-sm text-muted-foreground">
        {t("checking")}
      </p>
    );
  }
  if (readiness.loadError) {
    return (
      <Alert variant="destructive" appearance="light">
        <AlertDescription className="flex flex-wrap items-center justify-between gap-3">
          {resolveErrorMessage(readiness.loadError, tErrors, t("loadError"))}
          <Button variant="outline" size="sm" onClick={readiness.retry}>
            {tCommon("retry")}
          </Button>
        </AlertDescription>
      </Alert>
    );
  }
  if (readiness.unfinished.length === 0) return null;

  return (
    <div className="space-y-3">
      <Alert variant="warning" appearance="light">
        <AlertContent>
          <AlertTitle>{t("title")}</AlertTitle>
          <AlertDescription>
            <ul className="list-disc space-y-1 ps-4">
              {readiness.unfinished.map((item) => (
                <UnfinishedItem key={item.code} item={item} />
              ))}
            </ul>
          </AlertDescription>
        </AlertContent>
      </Alert>
      <div className="flex items-start gap-2">
        <Checkbox
          id={checkboxId}
          checked={readiness.isAcknowledged}
          onCheckedChange={(checked) => {
            readiness.setAcknowledged(checked === true);
          }}
        />
        <Label htmlFor={checkboxId} className="font-normal">
          {t("acknowledge")}
        </Label>
      </div>
    </div>
  );
}
