import {
  createPromotionBatch,
  executeBatch,
  fetchExecuteReadiness,
  fetchPromotionBatch,
  fetchPromotionBatches,
  transitionBatch,
  updateDecision,
} from "./promotions-service";

export const PromotionsService = {
  fetchPromotionBatches,
  fetchPromotionBatch,
  createPromotionBatch,
  updateDecision,
  transitionBatch,
  fetchExecuteReadiness,
  executeBatch,
};
export type {
  CreatePromotionBatchInput,
  PromotionAction,
  PromotionBatchCreated,
  PromotionBatchDetail,
  PromotionBatchesQuery,
  PromotionBatchRecord,
  PromotionDecisionRecord,
  PromotionDecisionValue,
  PromotionExecutionReport,
  PromotionProposal,
  PromotionStatus,
  PromotionTransition,
  PromotionTransitionResult,
  UpdateDecisionInput,
} from "./promotions-type";
