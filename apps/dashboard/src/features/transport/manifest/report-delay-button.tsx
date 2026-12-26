"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@schoolhub/ui";
import { Clock } from "lucide-react";

import { TRIP_ALERT_CREATE_KEY } from "@/features/transport/transport-permissions";
import { useCurrentUser } from "@/hooks/use-current-user";
import { hasPermission } from "@/lib/permissions";
import type { RouteRecord, TripShift } from "@/services";
import { TRANSPORT_STATUS_ACTIVE } from "@/services/modules/transport/drivers/drivers-constant";
import { ReportDelayDialog } from "./report-delay-dialog";

/** Opens Report delay, for a holder of its key on a route that runs. */
export function ReportDelayButton({ route, shift }: { route: RouteRecord; shift: TripShift }) {
  const t = useTranslations("transport.delay");
  const { data: currentUser } = useCurrentUser();
  const [isOpen, setIsOpen] = useState(false);

  if (route.status !== TRANSPORT_STATUS_ACTIVE) return null;
  if (!hasPermission(currentUser, TRIP_ALERT_CREATE_KEY)) return null;
  return (
    <>
      <Button
        variant="primary"
        onClick={() => {
          setIsOpen(true);
        }}
      >
        <Clock aria-hidden="true" />
        {t("report")}
      </Button>
      {isOpen && <ReportDelayDialog route={route} shift={shift} onOpenChange={setIsOpen} />}
    </>
  );
}
