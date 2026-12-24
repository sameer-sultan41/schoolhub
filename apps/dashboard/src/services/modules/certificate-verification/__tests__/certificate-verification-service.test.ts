import type * as ApiClientModule from "@schoolhub/api-client";
import type { ApiClientConfig } from "@schoolhub/api-client";

import { publicCertificate, VERIFICATION_CODE } from "./certificate-verification-fixtures";

const mockPublicGet = jest.fn();
const mockSignedInGet = jest.fn();

jest.mock("@schoolhub/api-client", () => {
  const actual = jest.requireActual<typeof ApiClientModule>("@schoolhub/api-client");
  return {
    ...actual,
    createApiClient: jest.fn((config: ApiClientConfig) => ({
      get: config.getAccessToken ? mockSignedInGet : mockPublicGet,
    })),
  };
});

describe("certificate-verification-service", () => {
  it("asks with the code alone: no token, no cookie, no stored answer", async () => {
    const { verifyCertificate } = await import("../certificate-verification-service");
    mockPublicGet.mockResolvedValue({ data: publicCertificate() });

    await expect(verifyCertificate(VERIFICATION_CODE)).resolves.toEqual(publicCertificate());

    expect(mockPublicGet).toHaveBeenCalledWith("/public/certificates:verify", {
      query: { code: VERIFICATION_CODE },
      credentials: "omit",
      cache: "no-store",
    });
    expect(mockSignedInGet).not.toHaveBeenCalled();
  });
});
