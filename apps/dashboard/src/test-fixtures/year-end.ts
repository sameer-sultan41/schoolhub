import type { UnfinishedWork, YearEndReadiness } from "@/services";

/** What a year-end step is asked about; with no items, nothing is unfinished. */
export function yearEndReadiness(...unfinished: UnfinishedWork[]): YearEndReadiness {
  return { unfinished };
}

/** Two exams of the session without published results; override what a test needs. */
export function unfinishedWork(overrides: Partial<UnfinishedWork> = {}): UnfinishedWork {
  return {
    code: "unpublished_results",
    count: 2,
    names: ["Midterm", "Annual"],
    ends_on: null,
    ...overrides,
  };
}
