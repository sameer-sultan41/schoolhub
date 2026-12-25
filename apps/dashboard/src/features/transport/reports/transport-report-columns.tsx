"use client";

import { useMemo } from "react";
import { useLocale, useTranslations } from "next-intl";
import type { ColumnDef } from "@tanstack/react-table";

import { reportColumn as column } from "@/components/reports/report-column";
import {
  NO_FEE_REASON_KEYS,
  ROUTE_SHIFT_KEYS,
  VEHICLE_OWNERSHIP_KEYS,
  VEHICLE_TYPE_KEYS,
} from "@/features/transport/shared/transport-labels";
import {
  ReconciliationStateBadge,
  VehicleStatusBadge,
} from "@/features/transport/shared/transport-status-badge";
import { EMPTY_VALUE } from "@/lib/constants";
import { enumLabel } from "@/lib/enum-label";
import { formatDecimal, formatMoney } from "@/lib/format-decimal";
import { decimalFormat, formatDate, formatMonth } from "@/lib/helpers";
import type { TransportReportKind, TransportReportRowOf } from "@/services";
import { noFeeReason } from "@/services/modules/transport/reports/transport-reports-helper";

export type TransportReportColumns = {
  [K in TransportReportKind]: ColumnDef<TransportReportRowOf<K>>[];
};

/** Every kind's columns, each list typed on its kind's row. A null campus is a record every campus
 * shares; any other null is a figure there is nothing to work out from, shown as a dash. */
export function useTransportReportColumns(): TransportReportColumns {
  const t = useTranslations("transport");
  const locale = useLocale();

  return useMemo<TransportReportColumns>(() => {
    type Fleet = TransportReportRowOf<"fleet-register">;
    type Route = TransportReportRowOf<"route-utilization">;
    type Cost = TransportReportRowOf<"maintenance-cost">;
    type Billing = TransportReportRowOf<"billing-reconciliation">;
    const day = (value: string | null) => (value ? formatDate(value, locale) : EMPTY_VALUE);
    const money = (value: string | null) =>
      value === null ? EMPTY_VALUE : formatMoney(locale, value);
    const whole = (value: number | null) =>
      value === null ? EMPTY_VALUE : decimalFormat(locale, 0).format(value);
    const campus = <TRow extends { campus_name: string | null }>() =>
      column<TRow>(
        "campus",
        t("fields.campus"),
        (row) => row.campus_name ?? t("fields.allCampuses"),
      );

    return {
      "fleet-register": [
        column<Fleet>("vehicle", t("fields.registration"), (row) => row.registration_no),
        column<Fleet>("type", t("fields.vehicleType"), (row) =>
          enumLabel(t, VEHICLE_TYPE_KEYS, row.vehicle_type),
        ),
        column<Fleet>("model", t("fields.makeModel"), (row) => row.make_model || EMPTY_VALUE),
        column<Fleet>("seats", t("fields.capacity"), (row) => whole(row.capacity)),
        campus<Fleet>(),
        column<Fleet>("ownership", t("fields.ownership"), (row) =>
          enumLabel(t, VEHICLE_OWNERSHIP_KEYS, row.ownership),
        ),
        column<Fleet>("status", t("fields.status"), (row) => (
          <VehicleStatusBadge status={row.status} />
        )),
        column<Fleet>("insurance", t("fields.insuranceExpiry"), (row) => day(row.insurance_expiry)),
        column<Fleet>("fitness", t("fields.fitnessExpiry"), (row) => day(row.fitness_expiry)),
      ],
      "route-utilization": [
        column<Route>("route", t("fields.routeName"), (row) => row.route_name),
        campus<Route>(),
        column<Route>("shift", t("fields.shift"), (row) =>
          enumLabel(t, ROUTE_SHIFT_KEYS, row.shift),
        ),
        column<Route>(
          "vehicle",
          t("fields.vehicle"),
          (row) => row.registration_no ?? t("reports.noVehicle"),
        ),
        column<Route>("seats", t("fields.capacity"), (row) => whole(row.seats)),
        column<Route>("taken", t("fields.seatsTaken"), (row) => whole(row.seats_taken)),
        column<Route>("free", t("reports.columns.seatsFree"), (row) => whole(row.seats_free)),
        column<Route>("used", t("reports.columns.used"), (row) =>
          row.utilization_percent === null
            ? EMPTY_VALUE
            : t("reports.percent", { value: formatDecimal(locale, row.utilization_percent, 1) }),
        ),
      ],
      "maintenance-cost": [
        column<Cost>("vehicle", t("fields.vehicle"), (row) => row.registration_no),
        campus<Cost>(),
        column<Cost>("jobs", t("reports.columns.jobs"), (row) => whole(row.jobs)),
        column<Cost>("cost", t("maintenance.cost"), (row) => money(row.cost)),
        column<Cost>("tax", t("maintenance.tax"), (row) => money(row.tax_amount)),
        column<Cost>("total", t("reports.columns.total"), (row) => money(row.total)),
        column<Cost>("distance", t("reports.columns.distance"), (row) => whole(row.distance_km)),
        column<Cost>("perKm", t("reports.columns.costPerKm"), (row) => money(row.cost_per_km)),
        column<Cost>("downtime", t("reports.columns.downtime"), (row) => whole(row.downtime_days)),
      ],
      "billing-reconciliation": [
        column<Billing>("student", t("reports.columns.student"), (row) => (
          <span className="block">
            <span className="block">{row.student_name}</span>
            <span className="block text-xs text-muted-foreground">{row.admission_number}</span>
          </span>
        )),
        column<Billing>("month", t("reports.columns.month"), (row) => (
          <span className="block">
            <span className="block">{formatMonth(row.month, locale)}</span>
            <span className="block text-xs text-muted-foreground">{row.session_name}</span>
          </span>
        )),
        column<Billing>("routes", t("nav.routes"), (row) => row.routes || EMPTY_VALUE),
        column<Billing>("state", t("reports.columns.state"), (row) => (
          <span className="flex flex-col items-start gap-1">
            <ReconciliationStateBadge state={row.state} />
            {row.state === "no_fee_set" && (
              <span className="text-xs text-muted-foreground">
                {t(NO_FEE_REASON_KEYS[noFeeReason(row)])}
              </span>
            )}
          </span>
        )),
        column<Billing>("expected", t("reports.columns.expected"), (row) =>
          money(row.expected_amount),
        ),
        column<Billing>("invoiced", t("reports.columns.invoiced"), (row) =>
          money(row.invoiced_amount),
        ),
        column<Billing>("waived", t("reports.columns.waived"), (row) => money(row.waived_amount)),
        column<Billing>("unbilled", t("reports.columns.unbilled"), (row) =>
          money(row.unbilled_amount),
        ),
        column<Billing>("overBilled", t("reports.columns.overBilled"), (row) =>
          money(row.over_billed_amount),
        ),
      ],
    };
  }, [t, locale]);
}
