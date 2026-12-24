/** The stock movements' constants. Reads live under `INVENTORY_QUERY_MODULE`. */
export const STOCK_MOVEMENTS_RESOURCE = "stock-movements";

/** `StockMovement.reference`'s length and `StockTransferSerializer.reason`'s. */
export const STOCK_MOVEMENT_REFERENCE_MAX = 150;
export const STOCK_TRANSFER_REASON_MAX = 500;

/** The form fields a server error may name; any other is the form's own message. */
export const STOCK_MOVEMENT_ERROR_FIELDS = ["quantity", "issued_to_staff_id", "reference"] as const;
export const STOCK_TRANSFER_ERROR_FIELDS = ["to_item_id", "quantity", "reason"] as const;
