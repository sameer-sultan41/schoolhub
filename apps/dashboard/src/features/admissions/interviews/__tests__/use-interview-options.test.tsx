import { waitFor } from "@testing-library/react";

import { renderHookWithClient } from "@/test-utils";

import { useBookableApplications, useInterviewerOptions } from "../use-interview-options";

const mockGet = jest.fn();

jest.mock("@schoolhub/api-client", () => ({
  ...jest.requireActual<object>("@schoolhub/api-client"),
  createApiClient: () => ({
    get: (...args: unknown[]) => mockGet(...args) as unknown,
    post: jest.fn(),
    put: jest.fn(),
    patch: jest.fn(),
    delete: jest.fn(),
    refresh: jest.fn(),
  }),
}));

interface Query {
  page?: number;
  status?: string;
  employment_status?: string;
}

/** A two-page list that filters and pages as the server does. */
function serve(pages: Record<string, unknown>[][]) {
  mockGet.mockImplementation((_path: string, { query }: { query: Query }) => {
    const page = query.page ?? 1;
    const rows = (pages[page - 1] ?? []).filter(
      (row) =>
        (!query.status || row.status === query.status) &&
        (!query.employment_status || row.employment_status === query.employment_status),
    );
    return Promise.resolve({
      data: rows,
      meta: { pagination: { page, page_size: 100, total_count: 101, total_pages: pages.length } },
    });
  });
}

function staff(id: string, overrides: Record<string, unknown> = {}) {
  return {
    id,
    user_id: `user-${id}`,
    first_name: "Staff",
    last_name: id,
    employment_status: "active",
    ...overrides,
  };
}

function application(id: string) {
  return { id, applicant_name: "Child", application_no: id, status: "under_review" };
}

beforeEach(() => {
  mockGet.mockReset();
});

describe("useInterviewerOptions", () => {
  it("offers active staff with a portal account, from every page", async () => {
    serve([
      [
        staff("first"),
        staff("no-account", { user_id: null }),
        staff("exited", { employment_status: "exited" }),
      ],
      [staff("second")],
    ]);

    const { result } = renderHookWithClient(() => useInterviewerOptions());

    await waitFor(() => {
      expect(result.current.data).toEqual([
        { id: "first", name: "Staff first" },
        { id: "second", name: "Staff second" },
      ]);
    });
  });
});

describe("useBookableApplications", () => {
  it("offers the applications under review from every page", async () => {
    serve([[application("APP-1")], [application("APP-101")]]);

    const { result } = renderHookWithClient(() => useBookableApplications());

    await waitFor(() => {
      expect(result.current.data).toEqual([
        { id: "APP-1", name: "Child (APP-1)" },
        { id: "APP-101", name: "Child (APP-101)" },
      ]);
    });
  });
});
