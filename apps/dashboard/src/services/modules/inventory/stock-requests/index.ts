import {
  approveRequest,
  cancelRequest,
  createRequest,
  fetchCatalogPage,
  fetchOwnRequesterId,
  fetchRequestPage,
  issueRequest,
  rejectRequest,
} from "./stock-requests-service";

export const StockRequestsService = {
  fetchRequestPage,
  fetchCatalogPage,
  fetchOwnRequesterId,
  createRequest,
  approveRequest,
  rejectRequest,
  cancelRequest,
  issueRequest,
};
export type {
  StockCatalogQuery,
  StockCatalogRecord,
  StockRequestInput,
  StockRequestIssueInput,
  StockRequestItemRecord,
  StockRequestQuery,
  StockRequestRecord,
  StockRequestStatus,
} from "./stock-requests-type";
