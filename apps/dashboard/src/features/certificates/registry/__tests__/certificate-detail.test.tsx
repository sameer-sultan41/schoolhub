import { act, screen, waitFor, within } from "@testing-library/react";
import { toast } from "sonner";

import {
  asUser,
  expectHeldOpen,
  refusal,
  renderScreen,
} from "@/features/certificates/templates/__tests__/certificates-test-support";
import { ApiError, type CertificateWithJob, type IssuedCertificate } from "@/services";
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
import { deferred } from "@/services/modules/promotions/__tests__/promotions-fixtures";
import { numberedPage } from "@/test-fixtures/list-screen";
import { setMatchesMobile } from "@/test-utils";

import { DuplicateDialog } from "../duplicate-dialog";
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
  setMatchesMobile(false);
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
  async function openDuplicate(overrides: Partial<IssuedCertificate> = {}) {
    const { user, sheet } = await openSheet(overrides);
    await user.click(await sheet.findByRole("button", { name: "Issue duplicate" }));
    const dialog = within(await screen.findByRole("alertdialog"));
    return { user, sheet, dialog };
  }

  it("says that the original stays valid", async () => {
    const { dialog } = await openDuplicate({ expires_at: "2099-01-31T18:59:59Z" });

    expect(dialog.getByText(/The original stays valid/)).toBeInTheDocument();
  });

  it("says that the duplicate of an expired original is expired too", async () => {
    const { dialog } = await openDuplicate({ expires_at: "2020-01-31T18:59:59Z" });

    expect(dialog.getByText(/its duplicate is expired too/)).toBeInTheDocument();
    expect(dialog.queryByText(/stays valid/)).not.toBeInTheDocument();
  });

  it.each([
    ["dialog", false],
    ["drawer", true],
  ])("can't be closed before the answer, which it then shows: %s", async (_label, isMobile) => {
    setMatchesMobile(isMobile);
    const answer = deferred<CertificateWithJob>();
    issueDuplicate.mockReturnValue(answer.promise);
    fetchCertificate.mockResolvedValue(DUPLICATE);
    const onClose = jest.fn();
    const user = await renderScreen(
      <DuplicateDialog
        certificate={issuedCertificate()}
        keys={{ keyFor: () => "key", forget: jest.fn() }}
        onClose={onClose}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Issue duplicate" }));

    await expectHeldOpen(user);
    expect(onClose).not.toHaveBeenCalled();

    await act(async () => {
      answer.resolve({ certificate: DUPLICATE, jobId: JOB_ID });
      await answer.promise;
    });
    expect(await screen.findByText(DUPLICATE_SERIAL)).toBeInTheDocument();
  });

  /** Closes the dialog, opens it again from the sheet and confirms once more. */
  async function closeAndIssueAgain(
    { user, sheet, dialog }: Awaited<ReturnType<typeof openDuplicate>>,
    close: () => Promise<void> = () => user.click(dialog.getByRole("button", { name: "Cancel" })),
  ) {
    await close();
    await waitFor(() => {
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    });
    await user.click(await sheet.findByRole("button", { name: "Issue duplicate" }));
    const reopened = within(await screen.findByRole("alertdialog"));
    await user.click(reopened.getByRole("button", { name: "Issue duplicate" }));
    await waitFor(() => {
      expect(issueDuplicate).toHaveBeenCalledTimes(2);
    });
    const [first, second] = issueDuplicate.mock.calls.map((call) => call[1]);
    expect(first).toBeTruthy();
    expect(second).toBeTruthy();
    return { first, second };
  }

  it.each([
    ["a lost answer", new Error("offline")],
    [
      "a refusal that came before the key was read",
      new ApiError({
        code: "permission_denied",
        message: "You do not have permission to perform this action.",
        status: 403,
        url: "/issued-certificates/1:issue-duplicate",
      }),
    ],
  ])("sends the same key once it is opened again after %s", async (_label, failure) => {
    issueDuplicate.mockRejectedValue(failure);
    const opened = await openDuplicate();
    await opened.user.click(opened.dialog.getByRole("button", { name: "Issue duplicate" }));
    await waitFor(() => {
      expect(opened.dialog.getByRole("button", { name: "Cancel" })).toBeEnabled();
    });

    const { first, second } = await closeAndIssueAgain(opened);

    expect(second).toBe(first);
  });

  it("sends a new key once it is opened again after a refusal", async () => {
    issueDuplicate.mockRejectedValue(refusal("status", "This certificate is revoked."));
    const opened = await openDuplicate();
    await opened.user.click(opened.dialog.getByRole("button", { name: "Issue duplicate" }));
    await opened.dialog.findByText("This certificate is revoked.");

    const { first, second } = await closeAndIssueAgain(opened);

    expect(second).not.toBe(first);
  });

  it("sends a new key for another duplicate after the first was made", async () => {
    issueDuplicate.mockResolvedValue({ certificate: DUPLICATE, jobId: JOB_ID });
    const opened = await openDuplicate();
    fetchCertificate.mockImplementation((id) =>
      Promise.resolve(id === DUPLICATE_ID ? DUPLICATE : issuedCertificate()),
    );
    await opened.user.click(opened.dialog.getByRole("button", { name: "Issue duplicate" }));
    await screen.findByRole("dialog", { name: "Duplicate issued" });

    const { first, second } = await closeAndIssueAgain(opened, () =>
      opened.user.keyboard("{Escape}"),
    );

    expect(second).not.toBe(first);
  });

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
      expect(toast.success).toHaveBeenCalledWith(`Certificate ${SERIAL} revoked.`);
    });
    expect(revokeCertificate).toHaveBeenCalledWith(
      CERTIFICATE_ID,
      "Wrong name",
      expect.any(String),
    );
  });

  it("can't be closed before the answer", async () => {
    const answer = deferred<IssuedCertificate>();
    revokeCertificate.mockReturnValue(answer.promise);
    const { user, dialog } = await openRevoke();
    await user.type(dialog.getByRole("textbox", { name: "Reason" }), "Wrong name");
    await user.click(dialog.getByRole("button", { name: "Revoke" }));

    await expectHeldOpen(user);

    await act(async () => {
      answer.resolve(issuedCertificate({ status: "revoked" }));
      await answer.promise;
    });
    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: /^Revoke CHR/ })).not.toBeInTheDocument();
    });
  });

  it("sends the same key when tried again, and a new one for another reason", async () => {
    revokeCertificate.mockRejectedValue(new Error("offline"));
    const { user, dialog } = await openRevoke();
    const revoke = async (times: number) => {
      // While a request is out, the button's name also says so.
      await user.click(await dialog.findByRole("button", { name: "Revoke" }));
      await waitFor(() => {
        expect(revokeCertificate).toHaveBeenCalledTimes(times);
      });
      await dialog.findByText("Something went wrong. Please try again.");
    };
    await user.type(dialog.getByRole("textbox", { name: "Reason" }), "Wrong name");
    await revoke(1);
    await revoke(2);
    await user.type(dialog.getByRole("textbox", { name: "Reason" }), " and date");
    await revoke(3);

    const [first, second, third] = revokeCertificate.mock.calls.map((call) => call[2]);
    expect(first).toBeTruthy();
    expect(second).toBe(first);
    expect(third).not.toBe(first);
  });

  it("says that only the duplicate is revoked, and nothing of whether its original is valid", async () => {
    const { dialog } = await openRevoke({
      is_duplicate: true,
      expires_at: "2020-01-31T18:59:59Z",
    });

    expect(dialog.getByText(/Only this duplicate is revoked/)).toBeInTheDocument();
    expect(dialog.queryByText(/valid/)).not.toBeInTheDocument();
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
