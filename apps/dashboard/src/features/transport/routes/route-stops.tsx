"use client";

import { useState } from "react";
import {
  closestCenter,
  DndContext,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  type Announcements,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  sortableKeyboardCoordinates,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { useTranslations } from "next-intl";
import { Alert, AlertDescription, Button, Card, Skeleton } from "@schoolhub/ui";
import { Plus } from "lucide-react";

import { LoadErrorCard } from "@/components/load-error-card";
import { DeleteTransportDialog } from "@/features/transport/shared/delete-transport-dialog";
import { resolveErrorMessage } from "@/lib/error-message";
import { DRAG_ACTIVATION_DISTANCE, moveId } from "@/lib/reorder";
import { Services, type RouteStopRecord } from "@/services";
import { RouteStopRow } from "./route-stop-row";
import { StopFormDialog } from "./stop-form-dialog";
import { useRouteStops } from "./use-route-stops";

type Target = { action: "add" } | { action: "edit" | "remove"; stop: RouteStopRecord };

/**
 * A route's stops in the order they are served. A holder of `transport.route.update` adds, edits
 * and removes them, and reorders by drag (pointer or keyboard) or each row's move buttons; every
 * reorder sends the whole order. Times out of order are flagged on the stop and never block.
 */
export function RouteStops({ routeId, canUpdate }: { routeId: string; canUpdate: boolean }) {
  const t = useTranslations("transport.stops");
  const tErrors = useTranslations("errors");
  const { query, stops, reorder, isReordering, reorderError, announcement } =
    useRouteStops(routeId);
  const [target, setTarget] = useState<Target | null>(null);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: DRAG_ACTIVATION_DISTANCE } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const ids = stops.map((stop) => stop.id);
  const nameOf = (id: string | number) => stops.find((stop) => stop.id === String(id))?.name ?? "";
  const positionOf = (id: string | number) => ids.indexOf(String(id)) + 1;

  const announcements: Announcements = {
    onDragStart: ({ active }) => t("dragStart", { name: nameOf(active.id) }),
    onDragOver: ({ active, over }) =>
      over ? t("dragOver", { name: nameOf(active.id), position: positionOf(over.id) }) : undefined,
    onDragEnd: ({ active, over }) =>
      over
        ? t("dragEnd", { name: nameOf(active.id), position: positionOf(over.id) })
        : t("dragCancel"),
    onDragCancel: () => t("dragCancel"),
  };

  function move(from: number, to: number) {
    if (to < 0 || to >= ids.length || from === to) return;
    reorder(moveId(ids, from, to));
  }

  function handleDragEnd({ active, over }: DragEndEvent) {
    if (!over || active.id === over.id) return;
    move(ids.indexOf(String(active.id)), ids.indexOf(String(over.id)));
  }

  const close = (open: boolean) => {
    if (!open) setTarget(null);
  };

  function list() {
    // A failed background refetch keeps the stops already on screen.
    if (query.isError && !query.data) {
      return (
        <LoadErrorCard
          message={resolveErrorMessage(query.error, tErrors, t("loadError"))}
          onRetry={() => {
            void query.refetch();
          }}
        />
      );
    }
    if (query.isPending) {
      return (
        <div role="status">
          <span className="sr-only">{t("loading")}</span>
          <Skeleton className="h-40 w-full" />
        </div>
      );
    }
    if (stops.length === 0) {
      return (
        <p className="text-sm text-muted-foreground">{canUpdate ? t("empty") : t("emptyView")}</p>
      );
    }
    return (
      <DndContext
        sensors={sensors}
        collisionDetection={closestCenter}
        onDragEnd={handleDragEnd}
        accessibility={{
          announcements,
          screenReaderInstructions: { draggable: t("dragInstructions") },
        }}
      >
        <SortableContext items={ids} strategy={verticalListSortingStrategy}>
          <ol aria-label={t("caption")} className="flex flex-col gap-2">
            {stops.map((stop, index) => (
              <RouteStopRow
                key={stop.id}
                stop={stop}
                index={index}
                count={stops.length}
                canUpdate={canUpdate}
                // A move is worked out from the list on screen, so it waits until that settles.
                moveDisabled={isReordering || query.isFetching}
                actionsDisabled={isReordering}
                onMove={move}
                onEdit={() => {
                  setTarget({ action: "edit", stop });
                }}
                onRemove={() => {
                  setTarget({ action: "remove", stop });
                }}
              />
            ))}
          </ol>
        </SortableContext>
      </DndContext>
    );
  }

  return (
    <Card className="flex flex-col gap-4 p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h2 className="text-base font-semibold text-foreground">{t("title")}</h2>
          {canUpdate && <p className="text-sm text-muted-foreground">{t("description")}</p>}
        </div>
        {canUpdate && (
          <Button
            type="button"
            variant="outline"
            disabled={isReordering}
            onClick={() => {
              setTarget({ action: "add" });
            }}
          >
            <Plus aria-hidden="true" />
            {t("add")}
          </Button>
        )}
      </div>
      {reorderError && (
        <Alert variant="destructive">
          <AlertDescription>{reorderError}</AlertDescription>
        </Alert>
      )}
      <p className="sr-only" role="status">
        {announcement}
      </p>
      {list()}

      {target?.action === "add" && <StopFormDialog open onOpenChange={close} routeId={routeId} />}
      {target?.action === "edit" && (
        <StopFormDialog open onOpenChange={close} routeId={routeId} record={target.stop} />
      )}
      {target?.action === "remove" && (
        <DeleteTransportDialog
          open
          onOpenChange={close}
          title={t("removeTitle", { name: target.stop.name })}
          description={t("removeDescription")}
          deletedMessage={t("removed", { name: target.stop.name })}
          remove={() => Services.routeStops.deleteRouteStop(routeId, target.stop.id)}
        />
      )}
    </Card>
  );
}
