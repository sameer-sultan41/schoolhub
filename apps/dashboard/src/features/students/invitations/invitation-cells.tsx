"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { Badge, Button } from "@schoolhub/ui";

import { Paths } from "@/config/paths";
import type { GuardianInvitationRow } from "@/services";
import { PortalStatusBadge } from "@/features/students/portal-status-badge";

/** The children whose records the invitation opens, and any other link that is switched off. */
export function ChildrenCell({ guardian }: { guardian: GuardianInvitationRow }) {
  const t = useTranslations("students.invitations.children");
  if (guardian.children.length === 0 && !guardian.has_other_children) {
    return <span className="text-muted-foreground">{t("none")}</span>;
  }
  return (
    <ul className="space-y-0.5">
      {guardian.children.map((child) => (
        <li key={child.id}>
          <span className="text-foreground">{child.name}</span>{" "}
          <span className="text-muted-foreground">
            {child.class_name
              ? t("placement", { class: child.class_name, section: child.section_name ?? "" })
              : t("notEnrolled")}
            {!child.has_portal_access && ` ${t("accessOff")}`}
          </span>
        </li>
      ))}
      {guardian.has_other_children && <li className="text-muted-foreground">{t("unseen")}</li>}
    </ul>
  );
}

/** The account's status, or what has to be corrected before it can be invited. */
export function InvitationStatusCell({
  guardian: { problem, portal_status },
  canEdit,
}: {
  guardian: GuardianInvitationRow;
  canEdit: boolean;
}) {
  const t = useTranslations("students.invitations");
  if (problem === null) return <PortalStatusBadge status={portal_status} />;
  return (
    <div className="space-y-1">
      <Badge size="sm" variant="warning" appearance="light">
        {t(`problems.${problem}`)}
      </Badge>
      <p className="text-xs text-muted-foreground">
        {t(canEdit ? `fixes.${problem}` : "askAdmin")}
      </p>
    </div>
  );
}

export interface InvitationRowActionProps {
  guardian: GuardianInvitationRow;
  canEdit: boolean;
  onEdit: (id: string) => void;
}

/** Corrects the guardian; one whose child is the problem opens the child instead. */
export function InvitationRowAction({ guardian, canEdit, onEdit }: InvitationRowActionProps) {
  const t = useTranslations("students.invitations");
  const name = `${guardian.first_name} ${guardian.last_name}`;
  const [child] = guardian.children;

  if (guardian.problem === "not_eligible") {
    if (!child) return null;
    return (
      <Button variant="outline" size="sm" asChild>
        <Link
          href={Paths.STUDENT_SEARCH(child.name)}
          aria-label={t("openChild", { name: child.name })}
        >
          {t("openStudent")}
        </Link>
      </Button>
    );
  }
  if (!canEdit) return null;
  return (
    <Button
      variant="outline"
      size="sm"
      aria-label={t("editGuardian", { name })}
      onClick={() => {
        onEdit(guardian.id);
      }}
    >
      {t("edit")}
    </Button>
  );
}
