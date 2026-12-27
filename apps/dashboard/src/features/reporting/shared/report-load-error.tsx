"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { Button, EmptyState } from "@schoolhub/ui";
import { FileLock2, FileQuestion, PowerOff } from "lucide-react";

import { LoadErrorCard } from "@/components/load-error-card";
import { Paths } from "@/config/paths";
import { MODULE_DISABLED_CODE } from "@/lib/constants";
import { foldUnknownFieldErrors, NON_FIELD, resolveErrorMessage } from "@/lib/error-message";
import { ApiError } from "@/services";

export interface ReportLoadErrorProps {
  error: unknown;
  /** What failed, for an error that carries no reason. */
  fallback: string;
  onRetry: () => void;
  /** What a 404 means here and the list it leads back to; the report catalog unless given. */
  notFound?: { title: string; description: string; href: string; linkLabel: string };
}

/** Whether a refresh that failed means the record shown must go: it is not the viewer's to see. */
export function isReportRefusal(error: unknown): boolean {
  return error instanceof ApiError && (error.isPermissionDenied || error.isNotFound);
}

/** Why a reporting read failed. A refusal trying again cannot change has no Retry. */
export function ReportLoadError({ error, fallback, onRetry, notFound }: ReportLoadErrorProps) {
  const t = useTranslations("reporting");
  const tErrors = useTranslations("errors");

  if (error instanceof ApiError) {
    if (error.code === MODULE_DISABLED_CODE) {
      return (
        <EmptyState
          icon={PowerOff}
          title={t("refusals.moduleDisabled.title")}
          description={t("refusals.moduleDisabled.description")}
        />
      );
    }
    if (error.isPermissionDenied) {
      return (
        <EmptyState
          icon={FileLock2}
          title={t("refusals.permissionDenied.title")}
          description={t("refusals.permissionDenied.description")}
        />
      );
    }
    if (error.isNotFound) {
      return (
        <EmptyState
          icon={FileQuestion}
          title={notFound?.title ?? t("refusals.notFound.title")}
          description={notFound?.description ?? t("refusals.notFound.description")}
          action={
            <Button variant="outline" asChild>
              <Link href={notFound?.href ?? Paths.REPORTS}>
                {notFound?.linkLabel ?? t("nav.catalog")}
              </Link>
            </Button>
          }
        />
      );
    }
  }
  return (
    <LoadErrorCard
      message={resolveErrorMessage(foldUnknownFieldErrors(error), tErrors, fallback, NON_FIELD)}
      onRetry={onRetry}
    />
  );
}
