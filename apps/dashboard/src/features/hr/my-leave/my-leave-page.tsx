"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@schoolhub/ui";
import { Plus } from "lucide-react";

import { Toolbar, ToolbarActions, ToolbarHeading } from "@/app/(app)/shell/toolbar";
import { useCurrentUser } from "@/hooks/use-current-user";
import { hasPermission } from "@/lib/permissions";
import { BalanceCards } from "./balance-cards";
import { MyRequestsTable } from "./my-requests-table";
import { RequestFormDialog } from "./request-form-dialog";

/**
 * The viewer's own leave: this year's balances, their requests and a new request. Each part is
 * shown by its key (`hr-leave.md` §4), and the server enforces each: the balances need
 * `hr.leave-balance.view`, a request `hr.leave-request.create`.
 */
export function MyLeavePage() {
  const t = useTranslations("hr.myLeave");
  const { data: user } = useCurrentUser();
  const [formOpen, setFormOpen] = useState(false);
  const canCreate = hasPermission(user, "hr.leave-request.create");
  const canViewBalances = hasPermission(user, "hr.leave-balance.view");

  return (
    <div className="flex flex-col gap-6">
      <Toolbar>
        <ToolbarHeading title={t("title")} description={t("summary")} />
        {canCreate && (
          <ToolbarActions>
            <Button
              onClick={() => {
                setFormOpen(true);
              }}
            >
              <Plus aria-hidden="true" />
              {t("newRequest")}
            </Button>
          </ToolbarActions>
        )}
      </Toolbar>
      {canViewBalances && <BalanceCards />}
      <MyRequestsTable />
      {formOpen && <RequestFormDialog open onOpenChange={setFormOpen} />}
    </div>
  );
}
