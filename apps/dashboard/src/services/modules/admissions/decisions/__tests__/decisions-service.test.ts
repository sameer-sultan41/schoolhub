import type * as ApiClientModule from "@schoolhub/api-client";
import type { ApiClientConfig } from "@schoolhub/api-client";

const mockGet = jest.fn();
const mockPost = jest.fn();
const mockPatch = jest.fn();

jest.mock("@schoolhub/api-client", () => {
  const actual = jest.requireActual<typeof ApiClientModule>("@schoolhub/api-client");
  return {
    ...actual,
    createApiClient: jest.fn((_config: ApiClientConfig) => ({
      get: mockGet,
      post: mockPost,
      put: jest.fn(),
      patch: mockPatch,
      delete: jest.fn(),
      refresh: jest.fn(),
    })),
  };
});

const PAGE_META = { pagination: { page: 1, page_size: 10, total_count: 1, total_pages: 1 } };
const ID = "4b0c8f8e-1f2a-4c3d-9e8f-0a1b2c3d4e5f";

beforeEach(() => {
  jest.resetModules();
  for (const mock of [mockGet, mockPost, mockPatch]) mock.mockReset();
  mockGet.mockResolvedValue({ data: [], meta: PAGE_META });
  mockPost.mockResolvedValue({ data: { id: ID }, meta: undefined });
  mockPatch.mockResolvedValue({ data: { id: ID } });
});

describe("decisions-service", () => {
  it("lists the approval queue by outcome", async () => {
    const { fetchDecisionPage } = await import("../decisions-service");

    await fetchDecisionPage({ status: "pending_approval", outcome: "accepted", campaignId: ID });

    expect(mockGet).toHaveBeenCalledWith("/admission-decisions", {
      query: { status: "pending_approval", decision: "accepted", campaign: ID, page_size: 25 },
    });
  });

  it("drafts, approves, returns, confirms and enrolls on their own paths", async () => {
    const service = await import("../decisions-service");
    const draft = { application_id: ID, decision: "accepted" as const, reason: "Strong." };

    await service.fetchDecision(ID);
    await service.draftDecision(draft);
    await service.approveDecision(ID, { seat_override_reason: "" });
    await service.returnDecision(ID, { comment: "Check documents." });
    await service.confirmOffer(ID);

    expect(mockGet).toHaveBeenCalledWith(`/admission-decisions/${ID}`);
    expect(mockPost).toHaveBeenCalledWith("/admission-decisions", draft);
    expect(mockPost).toHaveBeenCalledWith(`/admission-decisions/${ID}:approve`, {
      seat_override_reason: "",
    });
    expect(mockPost).toHaveBeenCalledWith(`/admission-decisions/${ID}:return`, {
      comment: "Check documents.",
    });
    expect(mockPost).toHaveBeenCalledWith(`/admission-decisions/${ID}:confirm-offer`);
  });

  it("enrolls and reads the guardian candidates", async () => {
    mockGet.mockResolvedValue({ data: [{ id: ID, first_name: "Sara" }] });
    const service = await import("../decisions-service");
    const enroll = {
      first_name: "Ali",
      last_name: "Khan",
      gender: "male" as const,
      section_id: ID,
      admission_date: "2027-04-01",
      relationship: "mother" as const,
      guardian_id: ID,
      roll_number: "",
      duplicate_override_reason: "",
      capacity_override_reason: "",
    };

    await service.enrollApplicant(ID, enroll);
    const candidates = await service.fetchGuardianCandidates(ID);

    expect(mockPost).toHaveBeenCalledWith(`/admission-decisions/${ID}:enroll`, enroll);
    expect(mockGet).toHaveBeenCalledWith(`/admission-decisions/${ID}/guardian-candidates`);
    expect(candidates).toEqual([{ id: ID, first_name: "Sara" }]);
  });
});
