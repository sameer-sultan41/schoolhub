"use client";

import { useTranslations } from "next-intl";
import { useForm } from "react-hook-form";
import { Form } from "@schoolhub/ui";

import { Services, type LibraryMemberRecord } from "@/services";
import { MEMBER_NO_MAX } from "@/services/modules/library/members/members-constant";
import { ScanError } from "./scan-error";
import { ScanField } from "./scan-field";
import { useScanForm } from "./use-scan-form";

/** The first scan of an issue: whose card is it? */
export function MemberScanForm({ onFound }: { onFound: (member: LibraryMemberRecord) => void }) {
  const t = useTranslations("library");
  const form = useForm({ defaultValues: { member_no: "" } });

  const { onSubmit, attachBox, refusal, isPending } = useScanForm({
    form,
    field: "member_no",
    run: async ({ member_no }) => {
      const member = await Services.libraryMembers.findMemberByNumber(member_no.trim());
      if (!member) throw new ScanError(t("desk.issue.noMember"));
      return member;
    },
    onDone: onFound,
    focusOnMount: true,
  });

  return (
    <Form {...form}>
      <form noValidate onSubmit={onSubmit}>
        <ScanField
          form={form}
          name="member_no"
          label={t("desk.issue.memberNo")}
          maxLength={MEMBER_NO_MAX}
          submitLabel={t("desk.issue.findMember")}
          submittingLabel={t("desk.lookingUp")}
          isPending={isPending}
          attachBox={attachBox}
          refusal={refusal}
        />
      </form>
    </Form>
  );
}
