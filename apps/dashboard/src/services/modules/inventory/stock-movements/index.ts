import {
  fetchStockMovementPage,
  recordStockMovement,
  transferStock,
} from "./stock-movements-service";

export const StockMovementsService = {
  fetchStockMovementPage,
  recordStockMovement,
  transferStock,
};
export type {
  RecordableMovementType,
  StockMovementInput,
  StockMovementQuery,
  StockMovementRecord,
  StockMovementType,
  StockTransferInput,
  StockTransferResult,
} from "./stock-movements-type";
