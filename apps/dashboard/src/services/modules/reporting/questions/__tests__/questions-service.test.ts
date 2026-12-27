import type * as ApiClientModule from "@schoolhub/api-client";
import type { ApiClientConfig } from "@schoolhub/api-client";

import { reportAnswer } from "./questions-fixtures";

const mockGet = jest.fn();
const mockPost = jest.fn();

jest.mock("@schoolhub/api-client", () => {
  const actual = jest.requireActual<typeof ApiClientModule>("@schoolhub/api-client");
  return {
    ...actual,
    createApiClient: jest.fn((_config: ApiClientConfig) => ({
      get: mockGet,
      post: mockPost,
      put: jest.fn(),
      patch: jest.fn(),
      delete: jest.fn(),
      refresh: jest.fn(),
    })),
  };
});

beforeEach(() => {
  jest.resetModules();
  jest.clearAllMocks();
});

const { resolved, result, suggestions } = reportAnswer();
const DATA = { resolved, result, suggestions };

describe("questions-service", () => {
  it("sends the question and reads the answer with its meta", async () => {
    const { askReport } = await import("../questions-service");
    mockPost.mockResolvedValue({
      data: DATA,
      meta: { ai_request_id: "5c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f", budget_warning: true },
    });

    expect(await askReport("fees last month")).toEqual({
      ...DATA,
      isAnswered: true,
      budgetWarning: true,
    });
    expect(mockPost).toHaveBeenCalledWith("/reports:query", { question: "fees last month" });
  });

  it("tells an answer AI never gave from one with no report", async () => {
    const { askReport } = await import("../questions-service");
    mockPost.mockResolvedValue({
      data: { resolved: null, result: null, suggestions: ["library.overdue"] },
      meta: { ai_request_id: null, budget_warning: false },
    });

    expect(await askReport("?")).toMatchObject({ isAnswered: false, budgetWarning: false });
  });
});
