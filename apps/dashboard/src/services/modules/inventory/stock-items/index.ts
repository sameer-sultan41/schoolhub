import {
  correctOpeningCost,
  createStockItem,
  fetchOrderableStockItems,
  fetchStockItem,
  fetchStockItemPage,
  fetchStockPurchasePage,
  fetchTransferTargets,
  setStockItemStatus,
  triggerStockItemImport,
  updateStockItem,
} from "./stock-items-service";

export const StockItemsService = {
  fetchStockItemPage,
  fetchOrderableStockItems,
  fetchStockItem,
  createStockItem,
  updateStockItem,
  setStockItemStatus,
  correctOpeningCost,
  triggerStockItemImport,
  fetchStockPurchasePage,
  fetchTransferTargets,
};
export type {
  StockItemInput,
  StockItemQuery,
  StockItemRecord,
  StockItemStatus,
  StockItemUpdateInput,
  StockPurchaseQuery,
  StockPurchaseRecord,
  StockTransferTargets,
} from "./stock-items-type";
