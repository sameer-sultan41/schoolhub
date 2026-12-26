"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Alert, Badge, Button, Card, CardContent, EmptyState, Skeleton } from "@schoolhub/ui";
import { Bell } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { FilterSelect } from "@/components/filter-select";
import { LoadErrorCard } from "@/components/load-error-card";
import { useCursorList } from "@/hooks/use-cursor-list";
import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { resolveErrorMessage } from "@/lib/error-message";
import { queryKeys } from "@/lib/query-client";
import { Services, type NotificationRecord } from "@/services";
import { NOTIFICATIONS_QUERY_MODULE } from "@/services/modules/notifications/notifications-constant";
import {
  NOTIFICATION_CATEGORY_LABEL_KEY,
  NOTIFICATION_PRIORITY_BADGE,
  NOTIFICATION_PRIORITY_LABEL_KEY,
} from "./notification-labels";
import { inboxListKey } from "./notification-query-keys";
import { useMarkNotificationRead } from "./use-mark-notification-read";
import { useUnreadCount } from "./use-unread-count";
import { enumBadge, enumLabel } from "@/lib/enum-label";

const INBOX_PAGE_SIZE = 20;
type ReadFilter = "" | "unread" | "read";
const READ_PARAM: Record<ReadFilter, boolean | undefined> = {
  "": undefined,
  unread: false,
  read: true,
};

/** The newest `created_at` among the rows, as sent: what "mark all read" covers. */
function newestCreatedAt(rows: readonly NotificationRecord[]): string | undefined {
  let newest: NotificationRecord | undefined;
  for (const row of rows) {
    if (newest === undefined || Date.parse(row.created_at) > Date.parse(newest.created_at)) {
      newest = row;
    }
  }
  return newest?.created_at;
}

/** The rows, with the open one put back in its place when a re-read no longer returns it (read,
 * so gone from the Unread filter): its text must not vanish while someone is reading it. */
function withOpenRow(
  rows: readonly NotificationRecord[],
  open: NotificationRecord | null,
): readonly NotificationRecord[] {
  if (open === null || rows.some((row) => row.id === open.id)) return rows;
  const openedAt = Date.parse(open.created_at);
  const older = rows.findIndex((row) => Date.parse(row.created_at) < openedAt);
  const at = older === -1 ? rows.length : older;
  return [...rows.slice(0, at), open, ...rows.slice(at)];
}

/** The viewer's own inbox (`/notifications`, `/portal/notifications`), newest first. Opening an
 * item marks it read; Mark all read covers what is on screen, not what arrived after. */
export function NotificationInbox() {
  const t = useTranslations("notifications");
  const tCommon = useTranslations("common");
  const tErrors = useTranslations("errors");
  const locale = useLocale();
  const invalidate = useInvalidateModule(NOTIFICATIONS_QUERY_MODULE);
  const [filter, setFilter] = useState<ReadFilter>("");
  const [openRow, setOpenRow] = useState<NotificationRecord | null>(null);
  const { markRead, isError: markReadFailed } = useMarkNotificationRead();

  const { query, rows, stack, nextCursor, retry } = useCursorList<NotificationRecord>({
    resetKey: filter,
    queryKey: (cursor) => inboxListKey({ filter, cursor }),
    queryFn: (cursor) =>
      Services.notifications.listNotifications({
        read: READ_PARAM[filter],
        cursor,
        pageSize: INBOX_PAGE_SIZE,
      }),
  });

  const queryClient = useQueryClient();
  // On opening, the cached list and count may each be out of date: re-read both, without
  // restarting a request already under way.
  useEffect(() => {
    void queryClient.invalidateQueries(
      { queryKey: queryKeys.module(NOTIFICATIONS_QUERY_MODULE) },
      { cancelRefetch: false },
    );
  }, [queryClient]);

  // Each new count re-reads the list. Comparing counts would miss an arrival that coincides with a
  // read, which leaves the number as it was.
  const { dataUpdatedAt: countReadAt } = useUnreadCount();
  const lastCountReadAt = useRef(0);
  useEffect(() => {
    if (countReadAt === lastCountReadAt.current) return;
    const isFirstCount = lastCountReadAt.current === 0;
    lastCountReadAt.current = countReadAt;
    if (!isFirstCount) void queryClient.invalidateQueries({ queryKey: inboxListKey() });
  }, [queryClient, countReadAt]);

  const markAll = useMutation({
    mutationFn: (before: string | undefined) =>
      Services.notifications.markAllNotificationsRead(before),
    onSuccess: invalidate,
  });
  const shownRows = withOpenRow(rows, openRow);
  const newest = newestCreatedAt(rows);
  const hasUnread = rows.some((row) => row.read_at === null);
  const formatter = useMemo(
    () => new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }),
    [locale],
  );

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-heading text-xl font-semibold text-foreground">{t("title")}</h1>
        <div className="flex flex-wrap items-center gap-2">
          <FilterSelect
            label={t("filter.label")}
            allLabel={t("filter.all")}
            value={filter}
            onChange={(value) => {
              setFilter(value === "unread" || value === "read" ? value : "");
              setOpenRow(null);
            }}
            options={[
              { id: "unread", name: t("filter.unread") },
              { id: "read", name: t("filter.read") },
            ]}
          />
          <Button
            variant="outline"
            disabled={!hasUnread}
            isLoading={markAll.isPending}
            loadingLabel={t("markingAll")}
            onClick={() => {
              markAll.mutate(newest);
            }}
          >
            {t("markAllRead")}
          </Button>
        </div>
      </div>
      {markAll.isError && (
        <Alert variant="destructive">
          {resolveErrorMessage(markAll.error, tErrors, t("markAllFailed"))}
        </Alert>
      )}
      {markReadFailed && <Alert variant="destructive">{t("markReadFailed")}</Alert>}
      {query.isPending && <Skeleton className="h-32 w-full" />}
      {query.isError && !query.data && (
        <LoadErrorCard
          message={resolveErrorMessage(query.error, tErrors, t("loadError"))}
          onRetry={retry}
        />
      )}
      {query.data && shownRows.length === 0 && (
        <EmptyState icon={Bell} title={t("emptyTitle")} description={t("emptyDescription")} />
      )}
      {shownRows.length > 0 && (
        <ul className="space-y-2">
          {shownRows.map((notification) => {
            const isOpen = openRow?.id === notification.id;
            // A row put back by `withOpenRow` keeps its old `read_at`, but has been read.
            const isUnread = notification.read_at === null && rows.includes(notification);
            return (
              <li key={notification.id}>
                <Card>
                  <CardContent className="p-0">
                    <button
                      type="button"
                      aria-expanded={isOpen}
                      className="flex w-full flex-col gap-1 p-4 text-start"
                      onClick={() => {
                        setOpenRow(isOpen ? null : notification);
                        if (!isOpen) markRead(notification);
                      }}
                    >
                      <span className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-medium text-foreground">
                          {notification.title}
                        </span>
                        {isUnread && (
                          <Badge variant="primary" size="sm">
                            {t("unreadBadge")}
                          </Badge>
                        )}
                        <Badge variant="secondary" appearance="light" size="sm">
                          {enumLabel(t, NOTIFICATION_CATEGORY_LABEL_KEY, notification.category)}
                        </Badge>
                        {notification.priority !== "normal" && (
                          <Badge
                            variant={enumBadge(
                              NOTIFICATION_PRIORITY_BADGE,
                              notification.priority,
                              "secondary",
                            )}
                            appearance="light"
                            size="sm"
                          >
                            {enumLabel(t, NOTIFICATION_PRIORITY_LABEL_KEY, notification.priority)}
                          </Badge>
                        )}
                      </span>
                      <span className="text-xs text-muted-foreground">
                        {formatter.format(new Date(notification.created_at))}
                      </span>
                    </button>
                    {isOpen && (
                      <p className="border-t border-border p-4 text-sm whitespace-pre-wrap text-foreground">
                        {notification.body}
                      </p>
                    )}
                  </CardContent>
                </Card>
              </li>
            );
          })}
        </ul>
      )}
      {(stack.hasPrevious || nextCursor) && (
        <div className="flex justify-between gap-2">
          <Button
            variant="outline"
            size="sm"
            disabled={!stack.hasPrevious}
            onClick={() => {
              setOpenRow(null);
              stack.goPrevious();
            }}
          >
            {tCommon("previous")}
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={!nextCursor}
            onClick={() => {
              setOpenRow(null);
              if (nextCursor) stack.goNext(nextCursor);
            }}
          >
            {tCommon("next")}
          </Button>
        </div>
      )}
    </section>
  );
}
