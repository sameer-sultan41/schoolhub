import type { ModuleSection } from "@/components/module-sections/module-sections";
import { Paths } from "@/config/paths";

/**
 * The one list of Inventory sections, in tab order: tabs, the `/inventory` landing and the
 * sidebar's children all derive from it. Each is gated on its read key (module doc §4).
 */
export const INVENTORY_SECTIONS = [
  {
    href: Paths.INVENTORY_ASSETS,
    labelKey: "nav.assets",
    menuTitle: "Assets",
    permission: "inventory.asset.view",
  },
  {
    href: Paths.INVENTORY_MAINTENANCE,
    labelKey: "nav.maintenance",
    menuTitle: "Maintenance",
    permission: "inventory.maintenance.view",
  },
  {
    href: Paths.INVENTORY_STOCK,
    labelKey: "nav.stock",
    menuTitle: "Stock",
    permission: "inventory.stock-item.view",
  },
  {
    href: Paths.INVENTORY_STOCK_REQUESTS,
    labelKey: "stockRequests.title",
    menuTitle: "Requests",
    permission: ["inventory.stock-request.fulfil", "inventory.stock-request.approve"],
  },
  {
    href: Paths.INVENTORY_STOCK_ADJUSTMENTS,
    labelKey: "stockAdjustments.title",
    menuTitle: "Adjustments",
    permission: "inventory.stock-adjustment.view",
  },
  {
    href: Paths.INVENTORY_STOCK_AUDITS,
    labelKey: "stockAudits.title",
    menuTitle: "Stock counts",
    permission: "inventory.stock-audit.view",
  },
  {
    href: Paths.INVENTORY_SUPPLIERS,
    labelKey: "nav.suppliers",
    menuTitle: "Suppliers",
    permission: "inventory.supplier.view",
  },
  {
    href: Paths.INVENTORY_PURCHASE_ORDERS,
    labelKey: "nav.purchaseOrders",
    menuTitle: "Purchase orders",
    permission: "inventory.purchase-order.view",
  },
  {
    href: Paths.INVENTORY_PURCHASE_APPROVALS,
    labelKey: "nav.purchaseApprovals",
    menuTitle: "Approvals",
    permission: "inventory.purchase-order.approve",
  },
  {
    href: Paths.INVENTORY_CATEGORIES,
    labelKey: "nav.categories",
    menuTitle: "Asset categories",
    permission: "inventory.asset-category.view",
  },
  {
    href: Paths.INVENTORY_REPORTS,
    labelKey: "nav.reports",
    menuTitle: "Reports",
    permission: "inventory.report.view",
  },
  {
    href: Paths.INVENTORY_INSIGHTS,
    labelKey: "nav.insights",
    menuTitle: "Insights",
    permission: "inventory.insight.view",
  },
  {
    href: Paths.INVENTORY_SETTINGS,
    labelKey: "nav.settings",
    menuTitle: "Settings",
    permission: "inventory.setting.view",
  },
  {
    href: Paths.INVENTORY_MY_ITEMS,
    labelKey: "nav.myItems",
    menuTitle: "My items",
    permission: "inventory.custody.view",
  },
  {
    href: Paths.INVENTORY_MY_STOCK_REQUESTS,
    labelKey: "stockRequests.mine.title",
    menuTitle: "My requests",
    permission: "inventory.stock-request.view",
  },
] as const satisfies readonly ModuleSection[];
