"use client";

import { useId } from "react";
import { useTranslations } from "next-intl";
import { Alert, Badge, Checkbox, Label } from "@schoolhub/ui";

import {
  COPY_CHECK_BADGE,
  COPY_CHECK_KEYS,
  REFUSAL_KEYS,
} from "@/features/transport/shared/transport-labels";
import { enumBadge, enumLabel } from "@/lib/enum-label";
import type { CopyRiderCheck, CopyRidersPreview } from "@/services";
import { BULK_ASSIGN_MAX } from "@/services/modules/transport/assignments/assignments-constant";

export interface CopyRidersListProps {
  preview: CopyRidersPreview;
  /** The ids of the riders to copy. */
  selected: readonly string[];
  onChange: (ids: string[]) => void;
}

/** A route's riders: a checkbox for each that can be copied, the reason for each that cannot. */
export function CopyRidersList({ preview, selected, onChange }: CopyRidersListProps) {
  const t = useTranslations("transport");
  const headingId = useId();
  const idPrefix = useId();
  const ready = preview.riders.filter((rider) => rider.check === "ready");
  const isAll = selected.length === ready.length;
  const isOverSeats = preview.seats_left !== null && selected.length > preview.seats_left;

  function reason(rider: CopyRiderCheck): string | null {
    if (rider.code === null) return null;
    if (rider.code === "not_enrolled") return t("copyRiders.promoteFirst");
    // A code newer than this build: the server's own sentence says more than the code.
    return rider.code in REFUSAL_KEYS ? t(REFUSAL_KEYS[rider.code]) : rider.message;
  }

  function row(rider: CopyRiderCheck) {
    const id = `${idPrefix}-${rider.student_id}`;
    const why = reason(rider);
    const name = (
      <>
        {rider.student_name} <span className="text-muted-foreground">{rider.admission_number}</span>
      </>
    );
    return (
      <li key={rider.student_id} className="flex items-start gap-2 py-2 text-sm">
        {rider.check === "ready" && (
          <Checkbox
            id={id}
            checked={selected.includes(rider.student_id)}
            onCheckedChange={(checked) => {
              onChange(
                checked === true
                  ? [...selected, rider.student_id]
                  : selected.filter((chosen) => chosen !== rider.student_id),
              );
            }}
          />
        )}
        <div className="min-w-0 grow">
          {rider.check === "ready" ? (
            <Label htmlFor={id} variant="secondary">
              {name}
            </Label>
          ) : (
            <p>{name}</p>
          )}
          <p className="text-muted-foreground">
            {t("copyRiders.stops", {
              pickup: rider.pickup_stop_name,
              drop: rider.drop_stop_name,
            })}
          </p>
          {why && <p className="text-muted-foreground">{why}</p>}
        </div>
        {rider.check !== "ready" && (
          <Badge
            variant={enumBadge(COPY_CHECK_BADGE, rider.check, "warning")}
            appearance="light"
            className="shrink-0"
          >
            {enumLabel(t, COPY_CHECK_KEYS, rider.check)}
          </Badge>
        )}
      </li>
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-3">
        <p id={headingId} className="text-sm font-medium">
          {t("copyRiders.riders")}
        </p>
        <span role="status" className="text-sm text-muted-foreground">
          {t("bulk.selected", { count: selected.length })}
        </span>
      </div>
      {preview.riders.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("copyRiders.empty")}</p>
      ) : (
        <>
          {ready.length > 0 && (
            <div className="flex items-center gap-2">
              <Checkbox
                id={`${idPrefix}-all`}
                checked={isAll || (selected.length > 0 && "indeterminate")}
                onCheckedChange={() => {
                  onChange(isAll ? [] : ready.map((rider) => rider.student_id));
                }}
              />
              <Label htmlFor={`${idPrefix}-all`}>{t("bulk.selectAll")}</Label>
            </div>
          )}
          <ul
            aria-labelledby={headingId}
            className="max-h-64 divide-y divide-border overflow-y-auto rounded-md border border-border px-3"
          >
            {preview.riders.map(row)}
          </ul>
        </>
      )}
      {preview.unreachable_riders > 0 && (
        <p className="text-sm text-muted-foreground">
          {t("copyRiders.unreachable", { count: preview.unreachable_riders })}
        </p>
      )}
      {preview.seats_left !== null && (
        <Alert variant={isOverSeats ? "warning" : "info"} appearance="light">
          {t(isOverSeats ? "copyRiders.overSeats" : "copyRiders.seats", {
            count: preview.seats_left,
          })}
        </Alert>
      )}
      {selected.length > BULK_ASSIGN_MAX && (
        <Alert variant="destructive" appearance="light">
          {t("ride.tooMany", { max: BULK_ASSIGN_MAX })}
        </Alert>
      )}
    </div>
  );
}
