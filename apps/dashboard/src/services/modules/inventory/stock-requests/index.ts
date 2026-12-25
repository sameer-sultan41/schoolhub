import {
  approveRequest,
  cancelRequest,
  createRequest,
  fetchCatalogCampuses,
  fetchCatalogPage,
  fetchOwnRequesterId,
  fetchRequestPage,
  issueRequest,
  rejectRequest,
} from "./stock-requests-service";

export const StockRequestsService = {
  fetchRequestPage,
  fetchCatalogCampuses,
  fetchCatalogPage,
  fetchOwnRequesterId,
  createRequest,
  approveRequest,
  rejectRequest,
  cancelRequest,
  issueRequest,
};
export type {
  StockCatalogCampusRecord,
  StockCatalogQuery,
  StockCatalogRecord,
  StockRequestInput,
  StockRequestIssueInput,
  StockRequestItemRecord,
  StockRequestQuery,
  StockRequestRecord,
  StockRequestStatus,
} from "./stock-requests-type";
