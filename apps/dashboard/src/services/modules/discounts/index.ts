import {
  approveDiscount,
  createDiscount,
  listDiscounts,
  rejectDiscount,
  revokeDiscount,
  updateDiscount,
} from "./discounts-service";

export const DiscountsService = {
  listDiscounts,
  createDiscount,
  updateDiscount,
  approveDiscount,
  rejectDiscount,
  revokeDiscount,
};
export type {
  DiscountInput,
  DiscountRecord,
  DiscountsQuery,
  DiscountStatus,
  DiscountType,
} from "./discounts-type";
