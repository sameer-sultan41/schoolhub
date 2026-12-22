"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@schoolhub/ui";
import { Plus } from "lucide-react";

import { Toolbar, ToolbarActions, ToolbarHeading } from "@/app/(app)/shell/toolbar";
import { useCurrentUser } from "@/hooks/use-current-user";
import { hasPermission } from "@/lib/permissions";
import { ScheduleInterviewDialog } from "./schedule-interview-dialog";

/** Title and "Schedule interview" (`admissions.interview.create`). The API enforces. */
export function InterviewsToolbar() {
  const [open, setOpen] = useState(false);
  const t = useTranslations("admissions.interviews");
  const { data: currentUser } = useCurrentUser();
  const canCreate = hasPermission(currentUser, "admissions.interview.create");

  return (
    <>
      <Toolbar>
        <ToolbarHeading title={t("title")} description={t("summary")} />
        {canCreate && (
          <ToolbarActions>
            <Button
              variant="primary"
              onClick={() => {
                setOpen(true);
              }}
            >
              <Plus aria-hidden="true" />
              {t("schedule")}
            </Button>
          </ToolbarActions>
        )}
      </Toolbar>
      {open && <ScheduleInterviewDialog open onOpenChange={setOpen} />}
    </>
  );
}
