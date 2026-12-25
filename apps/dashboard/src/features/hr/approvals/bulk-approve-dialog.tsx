"use client";

import { useMemo, useState } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import {
  Badge,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
  Textarea,
} from "@schoolhub/ui";

import { FormDialogLayout } from "@/components/form-dialog-layout";
import { useFormDialogSubmit } from "@/hooks/use-form-dialog-submit";
import { queryKeys } from "@/lib/query-client";
import {
  Services,
  type StaffLeaveBulkOutcomeRecord,
  type StaffLeaveRequestRecord,
} from "@/services";
import { LEAVE_BALANCES_QUERY_MODULE } from "@/services/modules/leave-balances/leave-balances-constant";
import {
  STAFF_LEAVE_DECISION_ERROR_FIELDS,
  STAFF_LEAVE_NOTE_MAX_LENGTH,
  STAFF_LEAVE_QUERY_MODULE,
} from "@/services/modules/staff-leave-requests/staff-leave-requests-constant";
import {
  isBulkItemDecided,
  toStaffLeaveBulkItems,
} from "@/services/modules/staff-leave-requests/staff-leave-requests-helper";
import {
  createStaffLeaveNoteSchema,
  type StaffLeaveNoteFormValues,
} from "@/services/modules/staff-leave-requests/staff-leave-requests.schema";

export interface BulkApproveDialogProps {
  /** The selected requests, at most `STAFF_LEAVE_BULK_MAX`. */
  requests: readonly StaffLeaveRequestRecord[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/** One item's outcome, named by its staff member (an id the page no longer shows keeps its id). */
function BulkResultRow({ result, name }: { result: StaffLeaveBulkOutcomeRecord; name: string }) {
  const t = useTranslations("hr");
  const decided = isBulkItemDecided(result);
  return (
    <li className="flex flex-col gap-1 rounded-md border border-border px-3 py-2">
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm font-medium text-foreground">{name}</span>
        <Badge variant={decided ? "success" : "destructive"} appearance="light">
          {t(`approvals.bulk.outcome.${result.outcome}`)}
        </Badge>
      </div>
      {result.message && <span className="text-sm text-muted-foreground">{result.message}</span>}
    </li>
  );
}

/**
 * Approves the current step of every selected request in one `:bulk-approve`, with one optional
 * comment. Each id answers on its own: when every one is approved the dialog closes with a toast;
 * otherwise it stays open on the per-item results (the server's own sentence for a refusal), and
 * the queue behind it already shows what changed.
 *
 * Mounting contract: the caller mounts this only while it is open, with the selection it acts on.
 */
export function BulkApproveDialog({ requests, open, onOpenChange }: BulkApproveDialogProps) {
  const t = useTranslations("hr");
  const tCommon = useTranslations("common");
  const queryClient = useQueryClient();
  const [results, setResults] = useState<StaffLeaveBulkOutcomeRecord[] | null>(null);

  const names = useMemo(
    () => new Map(requests.map((request) => [request.id, request.staff_name])),
    [requests],
  );
  const schema = useMemo(
    () => createStaffLeaveNoteSchema({ noteTooLong: t("approvals.decision.noteTooLong") }),
    [t],
  );
  const form = useForm<StaffLeaveNoteFormValues>({
    resolver: zodResolver(schema),
    defaultValues: { note: "" },
  });

  const { handleSubmit, formError, isPending } = useFormDialogSubmit({
    form,
    mutationFn: (values: StaffLeaveNoteFormValues) =>
      Services.staffLeaveRequests.bulkApproveStaffLeave(
        toStaffLeaveBulkItems(requests),
        values.note,
      ),
    knownFields: STAFF_LEAVE_DECISION_ERROR_FIELDS,
    onSuccess: (outcomes) => {
      for (const queryModule of [STAFF_LEAVE_QUERY_MODULE, LEAVE_BALANCES_QUERY_MODULE]) {
        void queryClient.invalidateQueries({ queryKey: queryKeys.module(queryModule) });
      }
      const decided = outcomes.filter(isBulkItemDecided).length;
      if (decided === outcomes.length) {
        toast.success(t("approvals.bulk.done", { count: decided }));
        onOpenChange(false);
        return;
      }
      setResults(outcomes);
    },
    fallbackMessage: tCommon("submitFailed"),
  });

  return (
    <FormDialogLayout
      open={open}
      onOpenChange={onOpenChange}
      title={t("approvals.bulk.title", { count: requests.length })}
      description={t("approvals.bulk.description")}
      form={form}
      onSubmit={handleSubmit}
      formError={formError}
      isPending={isPending}
      submittingLabel={t("approvals.bulk.submitting")}
      submitLabel={t("approvals.bulk.submit")}
      // The batch has been decided; a second send would only repeat the refusals.
      submitDisabled={results !== null}
    >
      {results ? (
        <section className="flex flex-col gap-2" aria-label={t("approvals.bulk.results")}>
          <p className="text-sm text-foreground" role="status">
            {t("approvals.bulk.summary", {
              decided: results.filter((result) => isBulkItemDecided(result)).length,
              total: results.length,
            })}
          </p>
          <ul className="flex flex-col gap-2">
            {results.map((result) => (
              <BulkResultRow
                key={result.id}
                result={result}
                name={names.get(result.id) ?? result.id}
              />
            ))}
          </ul>
        </section>
      ) : (
        <FormField
          control={form.control}
          name="note"
          render={({ field }) => (
            <FormItem>
              <FormLabel>{t("approvals.decision.note")}</FormLabel>
              <FormControl>
                <Textarea maxLength={STAFF_LEAVE_NOTE_MAX_LENGTH} {...field} />
              </FormControl>
              <FormDescription>{t("approvals.decision.noteHint")}</FormDescription>
              <FormMessage />
            </FormItem>
          )}
        />
      )}
    </FormDialogLayout>
  );
}
