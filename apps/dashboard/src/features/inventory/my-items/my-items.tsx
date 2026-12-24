"use client";

import { useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { Badge, Button, EmptyState } from "@schoolhub/ui";
import { Boxes, TriangleAlert } from "lucide-react";

import { ReasonDialog } from "@/features/fees/shared/reason-dialog";
import { ChildListCard } from "@/features/inventory/assets/child-list-card";
import { Fact } from "@/features/inventory/shared/fact";
import { useCurrentUser } from "@/hooks/use-current-user";
import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { usePageClamp } from "@/hooks/use-page-clamp";
import { DEFAULT_LIST_PAGE_SIZE } from "@/lib/constants";
import { formatDate } from "@/lib/helpers";
import { hasPermission } from "@/lib/permissions";
import { queryKeys } from "@/lib/query-client";
import { Services, type MyAssetRecord } from "@/services";
import {
  FAULT_DESCRIPTION_MAX,
  MY_ASSETS_RESOURCE,
} from "@/services/modules/inventory/my-assets/my-assets-constant";
import { INVENTORY_QUERY_MODULE } from "@/services/shared/inventory";

const NO_FIELDS: readonly string[] = [];

/** `/inventory/my-items`: what the signed-in staff member holds, and "Report a fault" for an item
 * with no open repair. */
export function MyItems() {
  const t = useTranslations("inventory.myItems");
  const { data: user } = useCurrentUser();
  const [page, setPage] = useState(1);
  const [faulty, setFaulty] = useState<MyAssetRecord | null>(null);
  const invalidateInventory = useInvalidateModule(INVENTORY_QUERY_MODULE);
  const canReport = hasPermission(user, "inventory.custody.report-fault");

  const params = { page, pageSize: DEFAULT_LIST_PAGE_SIZE };
  const query = useQuery({
    queryKey: queryKeys.list(INVENTORY_QUERY_MODULE, MY_ASSETS_RESOURCE, params),
    queryFn: () => Services.myAssets.fetchMyAssetPage(params),
    placeholderData: keepPreviousData,
  });
  usePageClamp({
    pageMeta: query.data?.pagination,
    isPlaceholderData: query.isPlaceholderData,
    error: query.error,
    pageIndex: page - 1,
    setPageIndex: (pageIndex) => {
      setPage(pageIndex + 1);
    },
  });

  return (
    <>
      <ChildListCard
        title={t("list.title")}
        query={query}
        loadError={t("list.loadError")}
        empty={
          <EmptyState
            icon={Boxes}
            title={t("list.emptyTitle")}
            description={t("list.emptyDescription")}
          />
        }
        page={page}
        onPageChange={setPage}
      >
        {(items) => (
          <ul className="grid gap-4 md:grid-cols-2" aria-label={t("list.title")}>
            {items.map((item) => (
              <MyItem
                key={item.asset_id}
                item={item}
                onReport={
                  canReport && item.repair_status === null
                    ? () => {
                        setFaulty(item);
                      }
                    : undefined
                }
              />
            ))}
          </ul>
        )}
      </ChildListCard>
      {faulty && (
        <ReasonDialog
          open
          onOpenChange={(open) => {
            if (!open) setFaulty(null);
          }}
          title={t("report.title", { tag: faulty.asset_tag })}
          intro={t("report.intro", { name: faulty.asset_name })}
          reasonLabel={t("report.description")}
          reasonMax={FAULT_DESCRIPTION_MAX}
          submitLabel={t("report.submit")}
          doneMessage={t("report.done", { tag: faulty.asset_tag })}
          queryModule={INVENTORY_QUERY_MODULE}
          action={(description) => Services.myAssets.reportFault(faulty.asset_id, description)}
          onError={invalidateInventory}
          knownFields={NO_FIELDS}
        />
      )}
    </>
  );
}

interface MyItemProps {
  item: MyAssetRecord;
  /** Left out when no fault can be reported on it. */
  onReport?: () => void;
}

function MyItem({ item, onReport }: MyItemProps) {
  const t = useTranslations("inventory.myItems");
  const locale = useLocale();
  return (
    <li className="flex min-w-0 flex-col gap-4 rounded-lg border border-border p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="font-medium break-words">{item.asset_name}</p>
          <p className="text-sm text-muted-foreground">
            <bdi>{item.asset_tag}</bdi>
          </p>
        </div>
        {item.repair_status !== null && (
          <Badge variant="warning" appearance="light">
            {t("inRepair")}
          </Badge>
        )}
      </div>
      <dl className="grid grid-cols-2 gap-x-3 gap-y-4">
        <Fact label={t("assignedOn")} value={formatDate(item.assigned_on, locale)} />
        <Fact
          label={t("dueBackOn")}
          value={item.due_back_on ? formatDate(item.due_back_on, locale) : t("noDueDate")}
        />
      </dl>
      {onReport && (
        <Button
          variant="outline"
          size="sm"
          className="w-fit"
          aria-label={t("report.actionFor", { tag: item.asset_tag })}
          onClick={onReport}
        >
          <TriangleAlert aria-hidden="true" />
          {t("report.action")}
        </Button>
      )}
    </li>
  );
}
