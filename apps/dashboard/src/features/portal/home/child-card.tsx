"use client";

import Link from "next/link";
import { Card, CardContent } from "@schoolhub/ui";
import { useLocale, useTranslations } from "next-intl";

import { Paths } from "@/config/paths";
import { formatDate } from "@/lib/helpers";
import type { PortalChild, PortalRide } from "@/services";
import { ATTENDANCE_STATUS_LABEL_KEY } from "@/features/portal/attendance/attendance-status";
import { RideStateBadge } from "@/features/transport/shared/transport-status-badge";
import { formatDecimal, formatMoney } from "@/lib/format-decimal";
import { enumLabel } from "@/lib/enum-label";

/** What the family should ask the school about, if anything. A request has nothing to confirm. */
function rideNoteKey(ride: PortalRide) {
  if (!ride.route_running) return "transport.notRunning";
  const isConfirmed = ride.vehicle_registration_no !== null && ride.driver_name !== null;
  return isConfirmed || ride.state === "pending" ? null : "transport.notConfirmed";
}

/** One child's summary: the cards the server sent, and none it left `null` (a module that is
 * off or a key the viewer lacks leaves its card out, not blank). */
export function ChildCard({ child, linked = true }: { child: PortalChild; linked?: boolean }) {
  const t = useTranslations("portal.home");
  const tAttendance = useTranslations("portal.attendance");
  const locale = useLocale();
  const { student, attendance, fees, latest_result: result, transport } = child;
  // The rides come before the requests, so this is the one to know about.
  const ride = transport?.rides[0];
  const rideNote = ride ? rideNoteKey(ride) : null;
  const name = `${student.first_name} ${student.last_name}`;
  const classLine = [student.class_name, student.section_name].filter(Boolean).join(" · ");

  return (
    <Card>
      <CardContent className="space-y-4">
        <div className="space-y-1">
          <h2 className="font-heading text-lg font-semibold text-foreground">
            {linked ? (
              <Link
                href={Paths.PORTAL_CHILD(student.id)}
                className="underline-offset-4 hover:underline"
              >
                {name}
              </Link>
            ) : (
              name
            )}
          </h2>
          <p className="text-sm text-muted-foreground">
            {[classLine, student.admission_number].filter(Boolean).join(" · ")}
          </p>
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {attendance ? (
            <Link
              href={Paths.PORTAL_ATTENDANCE(student.id)}
              className="space-y-1 rounded-lg border border-border p-3"
            >
              <p className="text-xs text-muted-foreground">{t("attendance.title")}</p>
              <p className="font-medium">
                {attendance.today
                  ? enumLabel(tAttendance, ATTENDANCE_STATUS_LABEL_KEY, attendance.today)
                  : t("attendance.notMarked")}
              </p>
              {attendance.month_percentage ? (
                <p className="text-xs text-muted-foreground">
                  {t("attendance.month", {
                    value: formatDecimal(locale, attendance.month_percentage, 1),
                  })}
                </p>
              ) : null}
            </Link>
          ) : null}
          {fees ? (
            <Link
              href={Paths.PORTAL_FEES(student.id)}
              className="space-y-1 rounded-lg border border-border p-3"
            >
              <p className="text-xs text-muted-foreground">{t("fees.title")}</p>
              <p className="font-medium tabular-nums">
                {formatMoney(locale, fees.outstanding_total)}
              </p>
              <p className="text-xs text-muted-foreground">
                {fees.outstanding_count === 0
                  ? t("fees.none")
                  : t("fees.count", { count: fees.outstanding_count })}
                {fees.next_due_date
                  ? ` · ${t("fees.nextDue", { date: formatDate(fees.next_due_date, locale) })}`
                  : ""}
              </p>
            </Link>
          ) : null}
          {result ? (
            <Link
              href={Paths.PORTAL_RESULTS(student.id)}
              className="space-y-1 rounded-lg border border-border p-3"
            >
              <p className="text-xs text-muted-foreground">{t("result.title")}</p>
              <p className="font-medium">{result.exam_name}</p>
              <p className="text-xs text-muted-foreground tabular-nums">
                {t("result.percentage", { value: formatDecimal(locale, result.percentage, 1) })}
                {result.grade ? ` · ${result.grade}` : ""}
              </p>
            </Link>
          ) : null}
          {ride ? (
            <Link
              href={Paths.PORTAL_TRANSPORT(student.id)}
              className="space-y-1 rounded-lg border border-border p-3"
            >
              <p className="text-xs text-muted-foreground">{t("transport.title")}</p>
              <p className="font-medium break-words">{ride.route_name}</p>
              <p className="text-xs break-words text-muted-foreground">
                {ride.route_shift === "afternoon" ? ride.drop_stop_name : ride.pickup_stop_name}
              </p>
              {rideNote ? <p className="text-xs">{t(rideNote)}</p> : null}
              {ride.state === "active" ? null : <RideStateBadge state={ride.state} />}
            </Link>
          ) : null}
        </div>
      </CardContent>
    </Card>
  );
}
