"use client";

import { useId } from "react";
import { Card, CardContent } from "@schoolhub/ui";
import { useLocale, useTranslations } from "next-intl";

import { DetailFact } from "@/components/detail-fact";
import { RideStateBadge } from "@/features/transport/shared/transport-status-badge";
import { formatMoney } from "@/lib/format-decimal";
import { formatDate } from "@/lib/helpers";
import type { PortalRide } from "@/services";
import { toTimeInput } from "@/services/modules/transport/route-stops/route-stops-helper";

/** One ride or request. A value the school has not set says so; it is never left blank or shown
 * as zero. */
export function RideCard({ ride }: { ride: PortalRide }) {
  const t = useTranslations("portal.transport");
  const locale = useLocale();
  const titleId = useId();
  const isRequest = ride.state === "pending";
  // "Riding" would contradict the note below it.
  const showsState = ride.route_running || ride.state !== "active";

  const stopAt = (stop: string, time: string | null) =>
    time ? t("stopAt", { stop, time: toTimeInput(time) }) : t("timeNotSet", { stop });

  function fee() {
    if (ride.monthly_fee === null) return t("feeNotSet");
    return Number(ride.monthly_fee) === 0 ? t("feeFree") : formatMoney(locale, ride.monthly_fee);
  }

  return (
    <li aria-labelledby={titleId}>
      <Card>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2
              id={titleId}
              className="min-w-0 font-heading text-base font-semibold break-words text-foreground"
            >
              {ride.route_name}
            </h2>
            {showsState ? <RideStateBadge state={ride.state} /> : null}
          </div>
          {ride.route_running ? null : <p className="text-sm">{t("notRunning")}</p>}
          {isRequest ? (
            <p className="text-sm text-muted-foreground">
              {ride.replaces_current ? t("changeNote") : t("requestNote")}
            </p>
          ) : null}
          <dl className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {ride.route_shift === "afternoon" ? null : (
              <DetailFact label={t("pickup")}>
                {stopAt(ride.pickup_stop_name, ride.pickup_time)}
              </DetailFact>
            )}
            {ride.route_shift === "morning" ? null : (
              <DetailFact label={t("drop")}>
                {stopAt(ride.drop_stop_name, ride.drop_time)}
              </DetailFact>
            )}
            {isRequest || !ride.route_running ? null : (
              <>
                <DetailFact label={t("vehicle")}>
                  {ride.vehicle_registration_no ?? t("notConfirmed")}
                </DetailFact>
                <DetailFact label={t("driver")}>{ride.driver_name ?? t("notConfirmed")}</DetailFact>
              </>
            )}
            <DetailFact label={t("fee")}>{fee()}</DetailFact>
            <DetailFact label={isRequest ? t("firstDayAsked") : t("firstDay")}>
              {formatDate(ride.start_date, locale)}
            </DetailFact>
            {isRequest ? null : (
              <DetailFact label={t("lastDay")}>
                {ride.end_date ? formatDate(ride.end_date, locale) : t("sessionEnd")}
              </DetailFact>
            )}
          </dl>
        </CardContent>
      </Card>
    </li>
  );
}
