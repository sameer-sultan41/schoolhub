"use client";

import { useMemo, type RefObject } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { useForm } from "react-hook-form";
import { Button, Form } from "@schoolhub/ui";

import { FormTextField } from "@/components/form-text-field";
import { useAttemptKey } from "@/features/library/shared/use-attempt-key";
import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { Services, type BookIssueRecord, type LibraryMemberRecord } from "@/services";
import { COPY_BARCODE_MAX } from "@/services/modules/library/copies/copies-constant";
import {
  ISSUE_ERROR_FIELDS,
  OVERRIDE_REASON_MAX,
} from "@/services/modules/library/issues/book-issues-constant";
import { toDueDateOverride } from "@/services/modules/library/issues/book-issues-helper";
import {
  createIssueCopyFormSchema,
  type IssueCopyFormValues,
} from "@/services/modules/library/issues/book-issues.schema";
import { LIBRARY_QUERY_MODULE } from "@/services/shared/library";
import { findScannedCopy } from "./find-copy";
import { ScanField } from "./scan-field";
import { useScanForm } from "./use-scan-form";

export interface IssueCopyFormProps {
  member: LibraryMemberRecord;
  /** Part of each attempt: a copy issued again after a return is a new loan, not a retry. A ref, so
   * a return sent while the copy is looked up counts too. */
  returnsSentRef: RefObject<number>;
  onIssued: (loan: BookIssueRecord) => void;
  onNextMember: () => void;
}

/** Each scan of a copy issues it to the member. A due date set here stays for the member's next
 * books. The API decides whether the member may borrow; its refusal shows beside the box. */
export function IssueCopyForm({
  member,
  returnsSentRef,
  onIssued,
  onNextMember,
}: IssueCopyFormProps) {
  const t = useTranslations("library");
  const invalidate = useInvalidateModule(LIBRARY_QUERY_MODULE);
  const send = useAttemptKey();

  const schema = useMemo(
    () =>
      createIssueCopyFormSchema({
        dateRequired: t("desk.issue.dueDateRequired"),
        reasonRequired: t("desk.issue.reasonRequired"),
      }),
    [t],
  );
  const form = useForm<IssueCopyFormValues>({
    resolver: zodResolver(schema),
    defaultValues: { code: "", due_on: "", override_reason: "" },
  });

  const { onSubmit, attachBox, refusal, isPending } = useScanForm({
    form,
    field: "code",
    run: async (values: IssueCopyFormValues) => {
      const copy = await findScannedCopy(values.code, t("desk.noCopy"));
      const input = { memberId: member.id, override: toDueDateOverride(values) };
      return send(JSON.stringify([copy.id, input, returnsSentRef.current]), (key) =>
        Services.bookIssues.issueCopy(copy.id, input, key),
      );
    },
    onDone: (loan) => {
      invalidate();
      onIssued(loan);
    },
    knownFields: ISSUE_ERROR_FIELDS,
    focusOnMount: true,
  });

  return (
    <Form {...form}>
      <form noValidate onSubmit={onSubmit} className="space-y-4">
        <ScanField
          form={form}
          name="code"
          label={t("desk.copyCode")}
          maxLength={COPY_BARCODE_MAX}
          submitLabel={t("desk.issue.submit")}
          submittingLabel={t("desk.issue.submitting")}
          isPending={isPending}
          attachBox={attachBox}
          refusal={refusal}
        />
        <div className="grid gap-4 sm:grid-cols-2">
          <FormTextField
            form={form}
            name="due_on"
            type="date"
            label={t("desk.issue.dueOn")}
            description={t("desk.issue.dueOnHint")}
          />
          <FormTextField
            form={form}
            name="override_reason"
            label={t("desk.issue.overrideReason")}
            maxLength={OVERRIDE_REASON_MAX}
            dir="auto"
          />
        </div>
        {/* Waits for the answer: a refusal nobody sees would look like an issue. */}
        <Button type="button" variant="outline" disabled={isPending} onClick={onNextMember}>
          {t("desk.issue.nextMember")}
        </Button>
      </form>
    </Form>
  );
}
