"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { Button } from "@schoolhub/ui";

import { Paths } from "@/config/paths";
import { useCurrentUser } from "@/hooks/use-current-user";
import { hasPermission } from "@/lib/permissions";
import { PORTAL_INVITE_PERMISSION } from "@/services/modules/students/students-constant";

/** The way to the invitations screen, for those who may invite; nothing for anyone else. */
export function InvitationsLink({ label }: { label: "open" | "openAfterImport" }) {
  const t = useTranslations("students.invitations");
  const { data: currentUser } = useCurrentUser();
  if (!hasPermission(currentUser, PORTAL_INVITE_PERMISSION)) return null;
  return (
    <Button variant="outline" asChild>
      <Link href={Paths.STUDENT_INVITATIONS}>{t(label)}</Link>
    </Button>
  );
}
