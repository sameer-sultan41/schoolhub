import {
  approveAdjustment,
  createAdjustment,
  fetchAdjustmentPage,
  rejectAdjustment,
  searchAdjustableItems,
} from "./stock-adjustments-service";

export const StockAdjustmentsService = {
  fetchAdjustmentPage,
  searchAdjustableItems,
  createAdjustment,
  approveAdjustment,
  rejectAdjustment,
};
export type {
  AdjustableStockItem,
  StockAdjustmentInput,
  StockAdjustmentKind,
  StockAdjustmentQuery,
  StockAdjustmentRecord,
  StockAdjustmentStatus,
} from "./stock-adjustments-type";
