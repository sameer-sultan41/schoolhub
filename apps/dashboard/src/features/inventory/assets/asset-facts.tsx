"use client";

import type { ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";
import {
  Avatar,
  AvatarFallback,
  AvatarImage,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@schoolhub/ui";

import { ASSET_CONDITION_LABEL_KEY } from "@/features/inventory/inventory-labels";
import { EMPTY_VALUE } from "@/lib/constants";
import { enumLabel } from "@/lib/enum-label";
import { formatMoney } from "@/lib/format-decimal";
import { formatDate, getInitials, stableSignedUrl } from "@/lib/helpers";
import type { AssetRecord } from "@/services";
import { useAssetLookups } from "./use-asset-lookups";
import { useAssetPhoto } from "./use-asset-photo";

function Fact({ label, value }: { label: string; value?: string | null }) {
  return (
    <div className="min-w-0 space-y-0.5">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="text-sm font-medium break-words">{value || EMPTY_VALUE}</dd>
    </div>
  );
}

function FactCard({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">{children}</CardContent>
    </Card>
  );
}

/** What the asset is and where, how it was bought, and how it left the register if it did. */
export function AssetFacts({ asset }: { asset: AssetRecord }) {
  const t = useTranslations("inventory");
  const locale = useLocale();
  const { categories, campuses, suppliers } = useAssetLookups();
  const photo = useAssetPhoto(asset);
  const photoUrl = stableSignedUrl(photo.data ?? null);
  const date = (value: string | null | undefined) => (value ? formatDate(value, locale) : null);

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <FactCard title={t("assets.facts.title")}>
        {asset.photo_file_id && (
          <Avatar className="size-24">
            {photoUrl && (
              <AvatarImage src={photoUrl} alt={t("assets.facts.photoAlt", { name: asset.name })} />
            )}
            <AvatarFallback>{getInitials(asset.name)}</AvatarFallback>
          </Avatar>
        )}
        <dl className="grid grid-cols-2 gap-x-3 gap-y-4">
          <Fact label={t("assets.columns.holder")} value={asset.holder_name} />
          <Fact label={t("assets.columns.campus")} value={campuses.nameOf(asset.campus_id)} />
          <Fact
            label={t("assets.columns.category")}
            value={categories.nameOf(asset.asset_category_id)}
          />
          <Fact label={t("assets.form.serialNo")} value={asset.serial_no} />
          <Fact
            label={t("assets.columns.condition")}
            value={enumLabel(t, ASSET_CONDITION_LABEL_KEY, asset.condition ?? "good")}
          />
        </dl>
      </FactCard>
      <FactCard title={t("assets.purchase.title")}>
        <dl className="grid grid-cols-2 gap-x-3 gap-y-4">
          <Fact label={t("assets.form.supplier")} value={suppliers.nameOf(asset.supplier_id)} />
          <Fact label={t("assets.form.purchaseDate")} value={date(asset.purchase_date)} />
          <Fact
            label={t("assets.form.purchaseCost")}
            value={asset.purchase_cost ? formatMoney(locale, asset.purchase_cost) : null}
          />
          <Fact label={t("assets.form.warrantyExpiry")} value={date(asset.warranty_expiry)} />
        </dl>
        {asset.purchase_order_id && (
          <p className="text-sm text-muted-foreground">{t("assets.purchase.fromOrder")}</p>
        )}
      </FactCard>
      {asset.disposed_on && (
        <FactCard title={t(asset.status === "lost" ? "assets.gone.lost" : "assets.gone.disposed")}>
          <dl className="grid grid-cols-2 gap-x-3 gap-y-4">
            <Fact label={t("assets.gone.date")} value={date(asset.disposed_on)} />
            <Fact label={t("assets.reason")} value={asset.disposal_reason} />
          </dl>
        </FactCard>
      )}
    </div>
  );
}
