"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { Button } from "@schoolhub/ui";

import { Toolbar, ToolbarActions, ToolbarHeading } from "@/app/(app)/shell/toolbar";
import { Paths } from "@/config/paths";

export function InvitationsToolbar() {
  const t = useTranslations("students.invitations");
  return (
    <Toolbar>
      <ToolbarHeading title={t("title")} description={t("description")} />
      <ToolbarActions>
        <Button variant="outline" asChild>
          <Link href={Paths.STUDENTS}>{t("backToStudents")}</Link>
        </Button>
      </ToolbarActions>
    </Toolbar>
  );
}
