import { screen, waitFor, within } from "@testing-library/react";
import { toast } from "sonner";

import {
  asUser,
  refusal,
  renderScreen,
} from "@/features/certificates/templates/__tests__/certificates-test-support";
import { ApiError, type IssuedCertificate } from "@/services";
import { JOB_ID } from "@/services/modules/certificate-documents/__tests__/certificate-documents-fixtures";
import {
  CERTIFICATE_ID,
  DUPLICATE_ID,
  DUPLICATE_SERIAL,
  issuedCertificate,
  newCertificate,
  SERIAL,
  VERIFICATION_URL,
} from "@/services/modules/certificate-registry/__tests__/certificate-registry-fixtures";
import { numberedPage } from "@/test-fixtures/list-screen";

import { RegistryScreen } from "../registry-screen";
import {
  fetchCertificate,
  fetchCertificatePage,
  issueDuplicate,
  REGISTRY_VIEWER,
  revokeCertificate,
  stubRegistry,
} from "./registry-test-support";

jest.mock("next/navigation", () => {
  const testUtils = jest.requireActual<{ createNavigationMock: () => object }>("@/test-utils");
  return testUtils.createNavigationMock();
});
jest.mock("sonner", () => ({
  toast: { success: jest.fn(), error: jest.fn(), warning: jest.fn() },
}));
jest.mock("@/services", () =>
  jest
    .requireActual<{ certificatesServicesMock: () => unknown }>(
      "../../templates/__tests__/certificates-services-mock",
    )
    .certificatesServicesMock(),
);

const DUPLICATE = newCertificate({
  id: DUPLICATE_ID,
  serial_number: DUPLICATE_SERIAL,
  is_duplicate: true,
  original_certificate_id: CERTIFICATE_ID,
});

/** Opens a certificate's sheet from its row. */
async function openSheet(overrides: Partial<IssuedCertificate> = {}) {
  const certificate = issuedCertificate(overrides);
  fetchCertificatePage.mockResolvedValue(numberedPage([certificate]));
  fetchCertificate.mockResolvedValue(certificate);
  const user = await renderScreen(<RegistryScreen />);
  await user.click(
    await screen.findByRole("button", { name: `Open ${certificate.serial_number}` }),
  );
  const sheet = within(await screen.findByRole("dialog"));
  return { user, sheet };
}

beforeEach(() => {
  stubRegistry();
});

describe("a certificate's sheet", () => {
  it("shows its facts and copies the link the API gave", async () => {
    const { user, sheet } = await openSheet({ expires_at: "2099-01-31T18:59:59Z" });

    expect(await sheet.findByText("2026-27")).toBeInTheDocument();
    expect(sheet.getByText("Sana Malik")).toBeInTheDocument();
    expect(await sheet.findByText("January 31st, 2099")).toBeInTheDocument();

    await user.click(sheet.getByRole("button", { name: "Copy the verification link" }));

    await expect(navigator.clipboard.readText()).resolves.toBe(VERIFICATION_URL);
  });

  it("says when it doesn't expire and needed no approval", async () => {
    const { sheet } = await openSheet({ auto_approved: true, approved_by_name: null });

    expect(await sheet.findByText("Doesn't expire")).toBeInTheDocument();
    expect(sheet.getByText("No approval needed")).toBeInTheDocument();
  });

  it("offers a viewer no action", async () => {
    asUser(REGISTRY_VIEWER);
    const { sheet } = await openSheet();
    await sheet.findByText("2026-27");

    expect(sheet.queryByRole("button", { name: "Revoke" })).not.toBeInTheDocument();
    expect(sheet.queryByRole("button", { name: "Issue duplicate" })).not.toBeInTheDocument();
  });

  it("shows when a revoked one was revoked, and still offers its PDF", async () => {
    const { sheet } = await openSheet({ status: "revoked", revoked_at: "2026-12-12T20:00:00Z" });

    expect(await sheet.findByText(/Revoked on December 13th, 2026/)).toBeInTheDocument();
    expect(sheet.getByRole("button", { name: `Download ${SERIAL}` })).toBeInTheDocument();
    expect(sheet.queryByRole("button", { name: "Revoke" })).not.toBeInTheDocument();
  });

  it("opens the original of a duplicate", async () => {
    const { user, sheet } = await openSheet({ ...DUPLICATE, has_pdf: true });
    const open = await sheet.findByRole("button", { name: "Open the original" });
    fetchCertificate.mockResolvedValue(issuedCertificate());

    await user.click(open);

    expect(await sheet.findByText(SERIAL)).toBeInTheDocument();
    expect(fetchCertificate).toHaveBeenLastCalledWith(CERTIFICATE_ID);
  });

  it("says when the certificate is gone", async () => {
    fetchCertificate.mockRejectedValue(
      new ApiError({ code: "not_found", message: "Not found.", status: 404, url: "/x" }),
    );
    const user = await renderScreen(<RegistryScreen />);
    await user.click(await screen.findByRole("button", { name: `Open ${SERIAL}` }));

    expect(await screen.findByText(/This certificate is gone/)).toBeInTheDocument();
  });

  it("reads it again on request when that failed", async () => {
    fetchCertificate.mockRejectedValueOnce(new Error("offline"));
    const user = await renderScreen(<RegistryScreen />);
    await user.click(await screen.findByRole("button", { name: `Open ${SERIAL}` }));
    await screen.findByText("The certificate couldn't be loaded.");

    await user.click(screen.getByRole("button", { name: "Try again" }));

    expect(await screen.findByText("2026-27")).toBeInTheDocument();
  });
});

describe("issuing a duplicate", () => {
  async function openDuplicate() {
    const { user, sheet } = await openSheet();
    await user.click(await sheet.findByRole("button", { name: "Issue duplicate" }));
    const dialog = within(await screen.findByRole("alertdialog"));
    return { user, dialog };
  }

  it("shows the new number", async () => {
    issueDuplicate.mockResolvedValue({ certificate: DUPLICATE, jobId: JOB_ID });
    const { user, dialog } = await openDuplicate();
    fetchCertificate.mockResolvedValue(DUPLICATE);

    await user.click(dialog.getByRole("button", { name: "Issue duplicate" }));

    const result = within(await screen.findByRole("dialog", { name: "Duplicate issued" }));
    expect(result.getByText(DUPLICATE_SERIAL)).toBeInTheDocument();
    expect(issueDuplicate.mock.calls[0]?.[0]).toBe(CERTIFICATE_ID);
  });

  it("sends the same key when an unanswered request is tried again", async () => {
    issueDuplicate
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValue({ certificate: DUPLICATE, jobId: JOB_ID });
    const { user, dialog } = await openDuplicate();
    await user.click(dialog.getByRole("button", { name: "Issue duplicate" }));
    await dialog.findByText("Something went wrong. Please try again.");

    await user.click(dialog.getByRole("button", { name: "Issue duplicate" }));

    await waitFor(() => {
      expect(issueDuplicate).toHaveBeenCalledTimes(2);
    });
    const [first, second] = issueDuplicate.mock.calls.map((call) => call[1]);
    expect(first).toBeTruthy();
    expect(second).toBe(first);
  });

  it("shows why it was refused and reloads the list", async () => {
    issueDuplicate.mockRejectedValue(refusal("status", "This certificate is revoked."));
    const { user, dialog } = await openDuplicate();
    const reads = fetchCertificatePage.mock.calls.length;

    await user.click(dialog.getByRole("button", { name: "Issue duplicate" }));

    expect(await dialog.findByText("This certificate is revoked.")).toBeInTheDocument();
    await waitFor(() => {
      expect(fetchCertificatePage.mock.calls.length).toBeGreaterThan(reads);
    });
  });
});

describe("revoking", () => {
  async function openRevoke(overrides: Partial<IssuedCertificate> = {}) {
    const { user, sheet } = await openSheet(overrides);
    await user.click(await sheet.findByRole("button", { name: "Revoke" }));
    const dialog = within(await screen.findByRole("dialog", { name: /^Revoke CHR/ }));
    return { user, dialog };
  }

  it("sends the reason, after warning that the duplicates go too", async () => {
    revokeCertificate.mockResolvedValue(issuedCertificate({ status: "revoked" }));
    const { user, dialog } = await openRevoke();
    expect(dialog.getByText(/Its duplicates are revoked too/)).toBeInTheDocument();

    await user.type(dialog.getByRole("textbox", { name: "Reason" }), "Wrong name");
    await user.click(dialog.getByRole("button", { name: "Revoke" }));

    await waitFor(() => {
      expect(toast.success).toHaveBeenCalledWith("Certificate revoked.");
    });
    expect(revokeCertificate).toHaveBeenCalledWith(CERTIFICATE_ID, "Wrong name");
  });

  it("says that a duplicate's original stays valid", async () => {
    const { dialog } = await openRevoke({ is_duplicate: true });

    expect(dialog.getByText(/The original stays valid/)).toBeInTheDocument();
  });

  it("needs a reason", async () => {
    const { user, dialog } = await openRevoke();

    await user.click(dialog.getByRole("button", { name: "Revoke" }));

    expect(await dialog.findByText("This field is required.")).toBeInTheDocument();
    expect(revokeCertificate).not.toHaveBeenCalled();
  });

  it("shows that somebody else revoked it first, and reloads the list", async () => {
    revokeCertificate.mockRejectedValue(refusal("status", "It is already revoked."));
    const { user, dialog } = await openRevoke();
    const reads = fetchCertificatePage.mock.calls.length;
    await user.type(dialog.getByRole("textbox", { name: "Reason" }), "Wrong name");

    await user.click(dialog.getByRole("button", { name: "Revoke" }));

    expect(await dialog.findByText("It is already revoked.")).toBeInTheDocument();
    await waitFor(() => {
      expect(fetchCertificatePage.mock.calls.length).toBeGreaterThan(reads);
    });
  });
});
