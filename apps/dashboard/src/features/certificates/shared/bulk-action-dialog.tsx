"use client";

import { useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { Alert, Button } from "@schoolhub/ui";
import { toast } from "sonner";

import { useConfirmAction } from "@/hooks/use-confirm-action";
import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import type { CertificateBulkOutcome } from "@/services";
import { isBulkItemDone } from "@/services/modules/certificate-documents/certificate-documents-helper";
import { CERTIFICATES_QUERY_MODULE } from "@/services/modules/certificates/certificates-constant";
import { FailureItem, FailureList } from "./failure-list";
import { PlainDialog } from "./plain-dialog";
import { useDocumentName, type NamedDocument } from "./use-document-name";

export interface BulkActionDialogProps {
  /** The ticked documents, at most `CERTIFICATE_BULK_MAX`. */
  documents: readonly NamedDocument[];
  title: string;
  description: string;
  submitLabel: string;
  action: (ids: string[]) => Promise<CertificateBulkOutcome[]>;
  /** Why a document the server can't find was left out; it sends no reason of its own. */
  notFoundReason?: string;
  /** What was done, in words; called only when something was. */
  describeDone: (done: readonly CertificateBulkOutcome[]) => string;
  /** The documents it was not done for, so the list can keep them ticked. */
  onSettled: (failedIds: string[]) => void;
  onClose: () => void;
  /** Anything else the action asks for. */
  children?: ReactNode;
}

/**
 * One action on the ticked documents. When all are done it closes with a toast. Otherwise it
 * stays open, naming each document left out and the server's reason. It can't be
 * closed before the answer, which would be lost with it. Mounted only while open.
 */
export function BulkActionDialog({
  documents,
  title,
  description,
  submitLabel,
  action,
  notFoundReason,
  describeDone,
  onSettled,
  onClose,
  children,
}: BulkActionDialogProps) {
  const t = useTranslations("certificates.documents.bulkResult");
  const tCommon = useTranslations("common");
  const documentName = useDocumentName();
  const invalidate = useInvalidateModule(CERTIFICATES_QUERY_MODULE);
  const [results, setResults] = useState<CertificateBulkOutcome[] | null>(null);

  const { error, isPending, confirm } = useConfirmAction({
    mutationFn: () => action(documents.map((document) => document.id)),
    onSuccess: (outcomes) => {
      invalidate();
      const failed = outcomes.filter((outcome) => !isBulkItemDone(outcome));
      onSettled(failed.map((outcome) => outcome.id));
      if (failed.length === 0) {
        toast.success(describeDone(outcomes));
        onClose();
        return;
      }
      setResults(outcomes);
    },
    onRefused: invalidate,
    fallbackMessage: tCommon("submitFailed"),
  });

  if (results) {
    const done = results.filter(isBulkItemDone);
    const failed = results.filter((result) => !isBulkItemDone(result));
    const names = new Map(documents.map((document) => [document.id, documentName(document)]));
    return (
      <PlainDialog title={title} onClose={onClose}>
        <div role="status" className="space-y-1 text-sm text-foreground">
          {done.length > 0 && <p>{describeDone(done)}</p>}
          <p>{t("notDone", { count: failed.length })}</p>
        </div>
        <FailureList label={t("notDoneLabel")}>
          {failed.map((result) => (
            <FailureItem
              key={result.id}
              name={names.get(result.id) ?? result.id}
              reason={result.message ?? notFoundReason ?? t("notFound")}
            />
          ))}
        </FailureList>
      </PlainDialog>
    );
  }

  return (
    <PlainDialog
      title={title}
      onClose={onClose}
      closeLabel={tCommon("cancel")}
      isPending={isPending}
      action={
        <Button
          type="button"
          onClick={confirm}
          isLoading={isPending}
          loadingLabel={tCommon("saving")}
        >
          {submitLabel}
        </Button>
      }
    >
      <p className="text-sm text-muted-foreground">{description}</p>
      {error && <Alert variant="destructive">{error}</Alert>}
      {children}
    </PlainDialog>
  );
}
