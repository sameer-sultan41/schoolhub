import {
  createStockItem,
  fetchStockItem,
  fetchStockItemPage,
  fetchStockPurchasePage,
  fetchTransferTargets,
  setStockItemStatus,
  updateStockItem,
} from "./stock-items-service";

export const StockItemsService = {
  fetchStockItemPage,
  fetchStockItem,
  createStockItem,
  updateStockItem,
  setStockItemStatus,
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
