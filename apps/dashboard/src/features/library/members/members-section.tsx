"use client";

import { Suspense } from "react";
import { useTranslations } from "next-intl";

import { SectionToolbar } from "@/components/section-toolbar";
import { MEMBER_KEYS } from "@/features/library/library-permissions";
import { MemberFormDialog } from "./member-form-dialog";
import { MembersTable } from "./members-table";

/** `/library/members`: who may borrow, with the add, limits and status dialogs. The table reads
 * the URL (`useSearchParams`), so it sits in a Suspense boundary. */
export function MembersSection() {
  const t = useTranslations("library");
  return (
    <div className="space-y-5">
      <SectionToolbar
        title={t("members.title")}
        description={t("members.summary")}
        addLabel={t("members.actions.create")}
        createKey={MEMBER_KEYS.create}
        readKey={MEMBER_KEYS.view}
        renderAddDialog={(onOpenChange) => <MemberFormDialog onOpenChange={onOpenChange} />}
      />
      <Suspense>
        <MembersTable />
      </Suspense>
    </div>
  );
}
