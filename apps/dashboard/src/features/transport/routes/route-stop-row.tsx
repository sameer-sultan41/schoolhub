"use client";

import type { CSSProperties } from "react";
import { useSortable } from "@dnd-kit/sortable";
import { useLocale, useTranslations } from "next-intl";
import { Badge, Button } from "@schoolhub/ui";
import { ArrowDown, ArrowUp, GripVertical, Pencil, Trash2, TriangleAlert } from "lucide-react";

import { STOP_WARNING_KEYS } from "@/features/transport/shared/transport-labels";
import { EMPTY_VALUE } from "@/lib/constants";
import { enumLabel } from "@/lib/enum-label";
import { formatMoney } from "@/lib/format-decimal";
import type { RouteStopRecord } from "@/services";
import { toTimeInput } from "@/services/modules/transport/route-stops/route-stops-helper";

export interface RouteStopRowProps {
  stop: RouteStopRecord;
  /** Zero-based place on the route. */
  index: number;
  count: number;
  /** `transport.route.update`: reorder, edit and remove. */
  canUpdate: boolean;
  /** Holds every move while the list is being reordered or read again. */
  moveDisabled: boolean;
  /** Holds Edit and Remove while a reorder is in flight. */
  actionsDisabled: boolean;
  onMove: (from: number, to: number) => void;
  onEdit: () => void;
  onRemove: () => void;
}

/** One stop: its place, name, times and fee, a warning for a time out of order, and (for an
 * editor) a drag handle, move up or down, edit and remove. */
export function RouteStopRow({
  stop,
  index,
  count,
  canUpdate,
  moveDisabled,
  actionsDisabled,
  onMove,
  onEdit,
  onRemove,
}: RouteStopRowProps) {
  const t = useTranslations("transport");
  const locale = useLocale();
  const { name } = stop;
  const { attributes, listeners, setNodeRef, transform, transition } = useSortable({
    id: stop.id,
    disabled: !canUpdate || moveDisabled,
  });
  const style: CSSProperties = {
    transform: transform ? `translate3d(${transform.x}px, ${transform.y}px, 0)` : undefined,
    transition,
  };

  return (
    <li
      ref={setNodeRef}
      style={style}
      aria-label={name}
      className="flex flex-wrap items-center gap-3 rounded-lg border border-border bg-card p-3"
    >
      {canUpdate && (
        <Button
          type="button"
          variant="ghost"
          mode="icon"
          size="sm"
          className="cursor-grab touch-none"
          disabled={moveDisabled}
          {...attributes}
          {...listeners}
          aria-label={t("stops.dragHandle", { name })}
        >
          <GripVertical aria-hidden="true" />
        </Button>
      )}
      <span className="w-6 text-sm text-muted-foreground">{index + 1}</span>
      <div className="flex min-w-0 flex-1 flex-col gap-1 text-sm">
        <span className="font-medium text-foreground">{name}</span>
        <span className="text-xs text-muted-foreground">
          {t("stops.times", {
            pickup: toTimeInput(stop.pickup_time) || EMPTY_VALUE,
            drop: toTimeInput(stop.drop_time) || EMPTY_VALUE,
          })}
          {stop.fee_amount &&
            ` · ${t("stops.fee", { amount: formatMoney(locale, stop.fee_amount) })}`}
        </span>
        {stop.warnings.length > 0 && (
          <span className="flex flex-wrap gap-1">
            {stop.warnings.map((warning) => (
              <Badge key={warning} variant="warning" appearance="light">
                <TriangleAlert aria-hidden="true" />
                {enumLabel(t, STOP_WARNING_KEYS, warning)}
              </Badge>
            ))}
          </span>
        )}
      </div>
      {canUpdate && (
        <div className="flex items-center gap-1">
          <Button
            type="button"
            variant="ghost"
            mode="icon"
            size="sm"
            aria-label={t("stops.moveUp", { name })}
            disabled={moveDisabled || index === 0}
            onClick={() => {
              onMove(index, index - 1);
            }}
          >
            <ArrowUp aria-hidden="true" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            mode="icon"
            size="sm"
            aria-label={t("stops.moveDown", { name })}
            disabled={moveDisabled || index === count - 1}
            onClick={() => {
              onMove(index, index + 1);
            }}
          >
            <ArrowDown aria-hidden="true" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            mode="icon"
            size="sm"
            aria-label={t("actions.editRow", { name })}
            disabled={actionsDisabled}
            onClick={onEdit}
          >
            <Pencil aria-hidden="true" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            mode="icon"
            size="sm"
            aria-label={t("actions.deleteRow", { name })}
            disabled={actionsDisabled}
            onClick={onRemove}
          >
            <Trash2 aria-hidden="true" />
          </Button>
        </div>
      )}
    </li>
  );
}
