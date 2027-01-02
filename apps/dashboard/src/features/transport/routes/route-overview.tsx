"use client";

import { useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Button, Card, CardContent } from "@schoolhub/ui";
import { Pencil, UserCog } from "lucide-react";

import { Toolbar, ToolbarActions, ToolbarHeading } from "@/app/(app)/shell/toolbar";
import { DetailFact } from "@/components/detail-fact";
import { CopyRidersButton } from "@/features/transport/assignments/copy-riders-button";
import { ManifestDownloadButton } from "@/features/transport/manifest/manifest-download-button";
import { ReportDelayButton } from "@/features/transport/manifest/report-delay-button";
import { ROUTE_SHIFT_KEYS } from "@/features/transport/shared/transport-labels";
import { ActiveStatusBadge } from "@/features/transport/shared/transport-status-badge";
import { useCampusOptions } from "@/features/transport/shared/use-campus-options";
import { EMPTY_VALUE } from "@/lib/constants";
import { enumLabel } from "@/lib/enum-label";
import { formatMoney } from "@/lib/format-decimal";
import type { RouteRecord } from "@/services";
import { TRANSPORT_STATUS_ACTIVE } from "@/services/modules/transport/drivers/drivers-constant";
import { DEFAULT_ROUTE_SHIFT } from "@/services/modules/transport/routes/routes-constant";
import { tripAt, tripsOf } from "@/services/modules/transport/routes/routes-helper";
import { AllocateRouteDialog } from "./allocate-route-dialog";
import { CoverStatus } from "./cover-status";
import { RouteFormDialog } from "./route-form-dialog";
import { SeatsTaken } from "./seats-taken";

/** A route's name and status, its vehicle and crew, and whether it can run today. Edit and
 * Allocate need `transport.route.update`. Anyone who may open the route can print its rider lists; copying its
 * riders to the next session needs `transport.assignment.assign`. */
export function RouteOverview({ route, canUpdate }: { route: RouteRecord; canUpdate: boolean }) {
  const t = useTranslations("transport");
  const locale = useLocale();
  const { campusName } = useCampusOptions();
  const [dialog, setDialog] = useState<"edit" | "allocate" | null>(null);
  const close = (open: boolean) => {
    if (!open) setDialog(null);
  };

  return (
    <div>
      <Toolbar>
        <div className="flex flex-wrap items-center gap-3">
          <ToolbarHeading title={route.name} description={route.code} />
          <ActiveStatusBadge status={route.status ?? TRANSPORT_STATUS_ACTIVE} />
        </div>
        {canUpdate && (
          <ToolbarActions>
            <Button
              variant="outline"
              onClick={() => {
                setDialog("edit");
              }}
            >
              <Pencil aria-hidden="true" />
              {t("routes.editTitle")}
            </Button>
            <Button
              variant="primary"
              onClick={() => {
                setDialog("allocate");
              }}
            >
              <UserCog aria-hidden="true" />
              {t("allocate.open")}
            </Button>
          </ToolbarActions>
        )}
      </Toolbar>
      <div className="mb-5 flex flex-wrap gap-2">
        {tripsOf(route).map((shift) => (
          <ManifestDownloadButton key={shift} route={route} shift={shift} />
        ))}
        <ReportDelayButton route={route} shift={tripAt(route, new Date().getHours())} />
        <CopyRidersButton route={route} />
      </div>
      <Card>
        <CardContent className="p-5">
          <dl className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <DetailFact label={t("fields.cover")}>
              <CoverStatus route={route} />
            </DetailFact>
            <DetailFact label={t("fields.vehicle")}>
              {route.vehicle_registration_no ?? EMPTY_VALUE}
            </DetailFact>
            <DetailFact label={t("fields.seatsTaken")}>
              <SeatsTaken route={route} />
            </DetailFact>
            <DetailFact label={t("fields.driver")}>{route.driver_name ?? EMPTY_VALUE}</DetailFact>
            <DetailFact label={t("fields.attendant")}>
              {route.attendant_name ?? EMPTY_VALUE}
            </DetailFact>
            <DetailFact label={t("fields.shift")}>
              {enumLabel(t, ROUTE_SHIFT_KEYS, route.shift ?? DEFAULT_ROUTE_SHIFT)}
            </DetailFact>
            <DetailFact label={t("fields.campus")}>{campusName(route.campus_id)}</DetailFact>
            <DetailFact label={t("fields.defaultFee")}>
              {route.default_fee_amount
                ? formatMoney(locale, route.default_fee_amount)
                : EMPTY_VALUE}
            </DetailFact>
          </dl>
        </CardContent>
      </Card>
      {dialog === "edit" && <RouteFormDialog open onOpenChange={close} record={route} />}
      {dialog === "allocate" && <AllocateRouteDialog open onOpenChange={close} route={route} />}
    </div>
  );
}
