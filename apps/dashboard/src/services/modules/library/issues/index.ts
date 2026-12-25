import {
  fetchBookIssuePage,
  fetchOpenLoan,
  issueCopy,
  markLoanLost,
  renewLoan,
  returnLoan,
} from "./book-issues-service";

export const BookIssuesService = {
  fetchBookIssuePage,
  fetchOpenLoan,
  issueCopy,
  returnLoan,
  renewLoan,
  markLoanLost,
};
export type {
  BookIssueRecord,
  BookIssuesQuery,
  BookIssueStatus,
  DueDateOverride,
  IssueCopyInput,
  ReturnCondition,
} from "./book-issues-type";
