"use client";

import { EmptyState } from "@schoolhub/ui";
import type { PermissionKey } from "@schoolhub/types";
import { Library } from "lucide-react";
import { useTranslations } from "next-intl";

import { ChildGate } from "@/features/portal/shell/child-gate";
import { usePortalSummary } from "@/features/portal/use-portal-summary";
import { useCurrentUser } from "@/hooks/use-current-user";
import { hasPermission } from "@/lib/permissions";
import { CatalogueSearch } from "./catalogue-search";
import { FineList } from "./fine-list";
import { LoanList } from "./loan-list";

/** One child's library: books on loan, fines, past loans and a catalogue search. Read-only. */
export function PortalLibrary() {
  return (
    <ChildGate>
      {(child) => <ChildLibrary key={child.student.id} studentId={child.student.id} />}
    </ChildGate>
  );
}

function ChildLibrary({ studentId }: { studentId: string }) {
  const t = useTranslations("portal.library");
  const modules = usePortalSummary().data?.modules;
  const { data: user } = useCurrentUser();

  if (!modules?.library) {
    return (
      <EmptyState
        icon={Library}
        title={t("unavailableTitle")}
        description={t("unavailableDescription")}
      />
    );
  }

  // Until the user is known a section shows, and the server still answers for itself.
  const mayRead = (key: PermissionKey) => user === undefined || hasPermission(user, key);

  return (
    <section className="space-y-4">
      <h1 className="font-heading text-xl font-semibold text-foreground">{t("title")}</h1>
      <LoanList studentId={studentId} kind="current" />
      {mayRead("library.fine.view") ? (
        <FineList studentId={studentId} hasFeesPage={modules.fees} />
      ) : null}
      <LoanList studentId={studentId} kind="past" />
      {mayRead("library.book.view") ? <CatalogueSearch /> : null}
    </section>
  );
}
