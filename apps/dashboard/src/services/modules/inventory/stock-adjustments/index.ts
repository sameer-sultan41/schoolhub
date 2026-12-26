import {
  approveAdjustment,
  createAdjustment,
  fetchAdjustmentPage,
  rejectAdjustment,
} from "./stock-adjustments-service";

export const StockAdjustmentsService = {
  fetchAdjustmentPage,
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
