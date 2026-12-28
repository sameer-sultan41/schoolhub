import type * as ApiClientModule from "@schoolhub/api-client";
import type { ApiClientConfig } from "@schoolhub/api-client";

import { toInvitationJobResult } from "../guardian-invitations-helper";
import {
  fetchInvitationPage,
  fetchInvitationSelection,
  fetchInvitationSummary,
  sendInvitations,
} from "../guardian-invitations-service";

const mockGet = jest.fn();
const mockPost = jest.fn();

jest.mock("@schoolhub/api-client", () => {
  const actual = jest.requireActual<typeof ApiClientModule>("@schoolhub/api-client");
  return {
    ...actual,
    createApiClient: jest.fn((_config: ApiClientConfig) => ({
      get: (...args: unknown[]): unknown => mockGet(...args),
      post: (...args: unknown[]): unknown => mockPost(...args),
      put: jest.fn(),
      patch: jest.fn(),
      delete: jest.fn(),
      refresh: jest.fn(),
    })),
  };
});

describe("guardian-invitations-service", () => {
  beforeEach(() => {
    mockGet.mockReset().mockResolvedValue({ data: [], meta: {} });
    mockPost.mockReset().mockResolvedValue({ data: { job_id: "job-1", status: "queued" } });
  });

  it("asks for a page with the filters given and leaves the empty ones out", async () => {
    await fetchInvitationPage({
      page: 2,
      pageSize: 25,
      ordering: "last_name",
      search: "raza",
      state: "problem",
      problem: "no_email",
      campusId: "campus-1",
      classId: "class-1",
      sectionId: "",
    });

    expect(mockGet).toHaveBeenCalledWith("/guardian-invitations", {
      query: {
        page: 2,
        page_size: 25,
        ordering: "last_name",
        search: "raza",
        state: "problem",
        problem: "no_email",
        campus_id: "campus-1",
        class_id: "class-1",
      },
    });
  });

  it("asks for the counts of one placement and the selection of one match", async () => {
    await fetchInvitationSummary({ classId: "class-1" });
    await fetchInvitationSelection({ state: "ready", search: "raza" });

    expect(mockGet.mock.calls).toEqual([
      ["/guardian-invitations/summary", { query: { class_id: "class-1" } }],
      ["/guardian-invitations/selection", { query: { state: "ready", search: "raza" } }],
    ]);
  });

  it("sends each guardian's id and version, under the key", async () => {
    const guardians = [{ id: "g1", version: "v1", has_other_children: true }];

    await expect(sendInvitations(guardians, "key-1")).resolves.toEqual({ jobId: "job-1" });

    expect(mockPost).toHaveBeenCalledWith(
      "/guardian-invitations:bulk-send",
      { guardians: [{ id: "g1", version: "v1" }] },
      { idempotencyKey: "key-1" },
    );
  });
});

describe("toInvitationJobResult", () => {
  it("lists the most frequent reason first and counts an unknown one as failed", () => {
    expect(
      toInvitationJobResult({
        invited: 4,
        not_attempted: 2,
        reasons: { changed: 1, no_email: 3, failed: 1, something_new: 1 },
      }),
    ).toEqual({
      invited: 4,
      notAttempted: 2,
      reasons: [
        { code: "no_email", count: 3 },
        { code: "failed", count: 2 },
        { code: "changed", count: 1 },
      ],
    });
  });
});
