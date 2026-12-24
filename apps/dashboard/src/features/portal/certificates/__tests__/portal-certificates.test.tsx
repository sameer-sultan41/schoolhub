import { ApiError } from "@schoolhub/api-client";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import type * as HelpersModule from "@/lib/helpers";
import { downloadFile } from "@/lib/helpers";
import { Services } from "@/services";
import {
  BONAFIDE_ID,
  certificateOption,
  CHARACTER_ID,
  ISSUED_ID,
  issuedToMe,
  myCertificate,
  REQUEST_ID,
} from "@/services/modules/my-certificates/__tests__/my-certificates-fixtures";
import { mocked, pick } from "@/test-fixtures/list-screen";
import { AYESHA_ID, BILAL_ID, portalDashboard } from "@/test-fixtures/portal";
import { USER_LOADED, UserLoaded } from "@/test-fixtures/user-loaded";
import { buildUser, renderWithProviders } from "@/test-utils";

import { PortalCertificates } from "../portal-certificates";

const mockUseParams = jest.fn();

jest.mock("next/navigation", () => ({
  useParams: () => mockUseParams() as unknown,
}));

jest.mock("@/services", () =>
  jest
    .requireActual<{ servicesMock: (domains: Record<string, string[]>) => unknown }>(
      "@/test-fixtures/services-mock",
    )
    .servicesMock({
      auth: ["fetchCurrentUser"],
      parentPortal: ["fetchPortalDashboard"],
      myCertificates: [
        "fetchMyCertificates",
        "fetchMyCertificateOptions",
        "requestMyCertificate",
        "cancelMyCertificate",
        "fetchMyCertificateDownloadUrl",
      ],
    }),
);

jest.mock("@/lib/helpers", () => ({
  ...jest.requireActual<typeof HelpersModule>("@/lib/helpers"),
  downloadFile: jest.fn(),
}));

const REQUEST_KEY = "certificates.certificate.request";
const api = Services.myCertificates;

/** The server's 422 on one field (`DomainRuleViolation`). */
function refusal(field: string, issue: string) {
  return new ApiError({
    code: "domain_rule_violation",
    message: issue,
    status: 422,
    url: "/my-certificates",
    details: [{ field, issue }],
  });
}

async function renderCertificates() {
  renderWithProviders(
    <>
      <UserLoaded />
      <PortalCertificates />
    </>,
  );
  await screen.findByText(USER_LOADED);
  return userEvent.setup();
}

async function openRequest() {
  const user = await renderCertificates();
  await user.click(await screen.findByRole("button", { name: "Request certificate" }));
  return { user, dialog: await screen.findByRole("dialog") };
}

/** Picks a certificate once the choices have loaded. */
async function choose(user: ReturnType<typeof userEvent.setup>, name: string) {
  await waitFor(() => {
    expect(screen.getByRole("combobox", { name: "Certificate" })).toBeEnabled();
  });
  await pick(user, "Certificate", name);
}

describe("PortalCertificates", () => {
  beforeEach(() => {
    mocked(downloadFile).mockReset();
    mocked(api.fetchMyCertificates).mockReset();
    mocked(api.fetchMyCertificateOptions).mockReset();
    mocked(api.requestMyCertificate).mockReset();
    mocked(api.cancelMyCertificate).mockReset();
    mocked(api.fetchMyCertificateDownloadUrl).mockReset();
    mockUseParams.mockReturnValue({ studentId: AYESHA_ID });
    mocked(Services.auth.fetchCurrentUser).mockResolvedValue(buildUser([REQUEST_KEY]));
    mocked(Services.parentPortal.fetchPortalDashboard).mockResolvedValue(portalDashboard());
    mocked(api.fetchMyCertificates).mockResolvedValue([myCertificate()]);
    mocked(api.fetchMyCertificateOptions).mockResolvedValue([certificateOption()]);
  });

  describe("the list", () => {
    it("asks for the child in the URL only", async () => {
      mockUseParams.mockReturnValue({ studentId: BILAL_ID });
      await renderCertificates();

      expect(await screen.findByText("Bonafide certificate")).toBeInTheDocument();
      expect(screen.getByText("Purpose: Bank account")).toBeInTheDocument();
      expect(mocked(api.fetchMyCertificates).mock.calls).toEqual([[BILAL_ID]]);
    });

    it("asks for nothing when the child is not the viewer's", async () => {
      mockUseParams.mockReturnValue({ studentId: ISSUED_ID });
      await renderCertificates();

      expect(await screen.findByText("Child not found")).toBeInTheDocument();
      expect(api.fetchMyCertificates).not.toHaveBeenCalled();
    });

    it("says when there is nothing yet", async () => {
      mocked(api.fetchMyCertificates).mockResolvedValue([]);
      await renderCertificates();

      expect(await screen.findByText("No certificates yet")).toBeInTheDocument();
    });

    it("offers to try again when the list fails to load", async () => {
      mocked(api.fetchMyCertificates).mockRejectedValueOnce(refusal("student", "No."));
      const user = await renderCertificates();

      await screen.findByText("We couldn't load the certificates. Please try again.");
      await user.click(screen.getByRole("button", { name: "Try again" }));

      expect(await screen.findByText("Bonafide certificate")).toBeInTheDocument();
    });

    it.each([
      ["draft", "With the school office"],
      ["pending_approval", "Waiting for approval"],
      ["approved", "Approved"],
      ["issued", "Issued"],
      ["rejected", "Rejected"],
      ["cancelled", "Cancelled"],
    ] as const)("shows %s, and Cancel only while the office has it", async (status, label) => {
      mocked(api.fetchMyCertificates).mockResolvedValue([myCertificate({ status })]);
      await renderCertificates();

      expect(await screen.findByText(label)).toBeInTheDocument();
      expect(screen.queryAllByRole("button", { name: /^Cancel request/ })).toHaveLength(
        status === "draft" ? 1 : 0,
      );
    });

    it("gives the school's reason for a rejection and for a cancellation", async () => {
      mocked(api.fetchMyCertificates).mockResolvedValue([
        myCertificate({ status: "rejected", rejection_reason: "Fees are due." }),
        issuedToMe({ status: "cancelled", cancel_reason: "Asked twice.", can_download: false }),
      ]);
      await renderCertificates();

      expect(
        await screen.findByText("The school rejected this request: Fees are due."),
      ).toBeInTheDocument();
      expect(
        screen.getByText("The school cancelled this request: Asked twice."),
      ).toBeInTheDocument();
    });
  });

  describe("the PDF", () => {
    const downloadName = /^Download the Character certificate/;

    it("downloads through the certificate's own link", async () => {
      mocked(api.fetchMyCertificates).mockResolvedValue([issuedToMe()]);
      mocked(api.fetchMyCertificateDownloadUrl).mockResolvedValue("https://signed.test/c.pdf");
      const user = await renderCertificates();

      await user.click(await screen.findByRole("button", { name: downloadName }));

      await waitFor(() => {
        expect(mocked(downloadFile)).toHaveBeenCalledWith("https://signed.test/c.pdf");
      });
      expect(api.fetchMyCertificateDownloadUrl).toHaveBeenCalledWith(ISSUED_ID);
    });

    it("says a certificate without its PDF is being prepared", async () => {
      mocked(api.fetchMyCertificates).mockResolvedValue([issuedToMe({ can_download: false })]);
      await renderCertificates();

      expect(await screen.findByText(/its PDF is being prepared/)).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: downloadName })).not.toBeInTheDocument();
    });

    it("offers none for a revoked certificate, and says why", async () => {
      mocked(api.fetchMyCertificates).mockResolvedValue([
        issuedToMe({ is_revoked: true, can_download: false }),
      ]);
      await renderCertificates();

      expect(await screen.findByText("Revoked")).toBeInTheDocument();
      expect(screen.getByText(/The school has revoked this certificate/)).toBeInTheDocument();
      expect(screen.queryByText(/being prepared/)).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: downloadName })).not.toBeInTheDocument();
    });

    it("reads the list again when it was revoked meanwhile", async () => {
      mocked(api.fetchMyCertificates)
        .mockResolvedValueOnce([issuedToMe()])
        .mockResolvedValue([issuedToMe({ is_revoked: true, can_download: false })]);
      mocked(api.fetchMyCertificateDownloadUrl).mockRejectedValue(new Error("404"));
      const user = await renderCertificates();

      await user.click(await screen.findByRole("button", { name: downloadName }));

      expect(await screen.findByText("Revoked")).toBeInTheDocument();
      expect(mocked(downloadFile)).not.toHaveBeenCalled();
    });

    it("says in place when the download fails", async () => {
      mocked(api.fetchMyCertificates).mockResolvedValue([issuedToMe()]);
      mocked(api.fetchMyCertificateDownloadUrl).mockRejectedValue(new Error("network"));
      const user = await renderCertificates();

      await user.click(await screen.findByRole("button", { name: downloadName }));

      expect(await screen.findByRole("alert")).toHaveTextContent(
        "The certificate couldn't be downloaded. Please try again.",
      );
    });
  });

  describe("cancelling", () => {
    async function confirmCancel() {
      const user = await renderCertificates();
      await user.click(
        await screen.findByRole("button", { name: "Cancel request for Bonafide certificate" }),
      );
      const dialog = await screen.findByRole("alertdialog");
      await user.click(within(dialog).getByRole("button", { name: "Cancel request" }));
    }

    it("withdraws the request once confirmed, and reads the list again", async () => {
      mocked(api.fetchMyCertificates)
        .mockResolvedValueOnce([myCertificate()])
        .mockResolvedValue([myCertificate({ status: "cancelled" })]);
      mocked(api.cancelMyCertificate).mockResolvedValue(myCertificate({ status: "cancelled" }));

      await confirmCancel();

      expect(await screen.findByText("Cancelled")).toBeInTheDocument();
      expect(api.cancelMyCertificate).toHaveBeenCalledWith(REQUEST_ID);
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    });

    it("shows the refusal and reads the list again when the office was first", async () => {
      const reason = "Only a request the office has not sent for approval can be cancelled.";
      mocked(api.cancelMyCertificate).mockRejectedValue(refusal("status", reason));

      await confirmCancel();

      expect(await screen.findByText(reason)).toBeInTheDocument();
      expect(screen.getByRole("alertdialog")).toBeInTheDocument();
      await waitFor(() => {
        expect(api.fetchMyCertificates).toHaveBeenCalledTimes(2);
      });
    });
  });

  describe("requesting", () => {
    it("is not offered without the key", async () => {
      mocked(Services.auth.fetchCurrentUser).mockResolvedValue(buildUser([]));
      await renderCertificates();

      await screen.findByText("Bonafide certificate");
      expect(screen.queryByRole("button", { name: "Request certificate" })).not.toBeInTheDocument();
    });

    it("shows the chosen certificate's own fields and sends them", async () => {
      mocked(api.requestMyCertificate).mockResolvedValue(myCertificate());
      const { user, dialog } = await openRequest();
      expect(within(dialog).queryByRole("textbox")).not.toBeInTheDocument();

      await choose(user, "Bonafide certificate");
      expect(within(dialog).getAllByRole("textbox")).toHaveLength(3);
      expect(within(dialog).getByRole("textbox", { name: "Home address" })).toBeRequired();
      expect(within(dialog).getByRole("textbox", { name: "Passport number" })).not.toBeRequired();
      await user.type(within(dialog).getByRole("textbox", { name: "Home address" }), "Lahore");
      await user.type(within(dialog).getByRole("textbox", { name: "Purpose" }), "Visa");
      await user.click(within(dialog).getByRole("button", { name: "Send request" }));

      await waitFor(() => {
        expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      });
      expect(api.requestMyCertificate).toHaveBeenCalledWith({
        student_id: AYESHA_ID,
        template_id: BONAFIDE_ID,
        purpose: "Visa",
        manual: { "manual.address": "Lahore", "manual.passport": "" },
      });
      expect(api.fetchMyCertificates).toHaveBeenCalledTimes(2);
    });

    it("refuses every required blank before sending", async () => {
      mocked(api.fetchMyCertificateOptions).mockResolvedValue([
        certificateOption({ purpose_required: true }),
      ]);
      const { user, dialog } = await openRequest();
      await choose(user, "Bonafide certificate");

      await user.click(within(dialog).getByRole("button", { name: "Send request" }));

      expect(await within(dialog).findAllByText("This field is required.")).toHaveLength(2);
      expect(api.requestMyCertificate).not.toHaveBeenCalled();
    });

    it("drops one certificate's fields when another is chosen", async () => {
      mocked(api.requestMyCertificate).mockResolvedValue(myCertificate());
      mocked(api.fetchMyCertificateOptions).mockResolvedValue([
        certificateOption(),
        certificateOption({ id: CHARACTER_ID, name: "Character certificate", fields_to_fill: [] }),
      ]);
      const { user, dialog } = await openRequest();
      await choose(user, "Bonafide certificate");
      await user.type(within(dialog).getByRole("textbox", { name: "Home address" }), "Lahore");

      await choose(user, "Character certificate");
      await user.click(within(dialog).getByRole("button", { name: "Send request" }));

      await waitFor(() => {
        expect(api.requestMyCertificate).toHaveBeenCalledWith(
          expect.objectContaining({ template_id: CHARACTER_ID, manual: {} }),
        );
      });
    });

    it("shows the server's reason when a request is already open", async () => {
      const reason = "A request for this certificate is already open for this student.";
      mocked(api.requestMyCertificate).mockRejectedValue(refusal("template_id", reason));
      const { user, dialog } = await openRequest();
      await choose(user, "Bonafide certificate");
      await user.type(within(dialog).getByRole("textbox", { name: "Home address" }), "Lahore");

      await user.click(within(dialog).getByRole("button", { name: "Send request" }));

      expect(await within(dialog).findByText(reason)).toBeInTheDocument();
      expect(
        within(dialog).getByRole("combobox", { name: "Certificate" }),
      ).toHaveAccessibleDescription(reason);
      await waitFor(() => {
        expect(api.fetchMyCertificates).toHaveBeenCalledTimes(2);
      });
    });

    it("shows at the top a reason that names no input", async () => {
      const reason = "The student already has this certificate for this session.";
      mocked(api.requestMyCertificate).mockRejectedValue(refusal("student_id", reason));
      const { user, dialog } = await openRequest();
      await choose(user, "Bonafide certificate");
      await user.type(within(dialog).getByRole("textbox", { name: "Home address" }), "Lahore");

      await user.click(within(dialog).getByRole("button", { name: "Send request" }));

      expect(await within(dialog).findByRole("alert")).toHaveTextContent(reason);
    });

    it("says when the school offers nothing", async () => {
      mocked(api.fetchMyCertificateOptions).mockResolvedValue([]);
      const { dialog } = await openRequest();

      expect(await within(dialog).findByText(/offers no certificates/)).toBeInTheDocument();
      expect(within(dialog).getByRole("button", { name: "Send request" })).toBeDisabled();
    });

    it("offers to load the choices again when they fail", async () => {
      mocked(api.fetchMyCertificateOptions).mockRejectedValueOnce(refusal("student", "No."));
      const { user, dialog } = await openRequest();

      await user.click(await within(dialog).findByRole("button", { name: "Try again" }));

      await waitFor(() => {
        expect(within(dialog).getByRole("combobox", { name: "Certificate" })).toBeEnabled();
      });
    });

    it("tells two languages of one certificate apart", async () => {
      mocked(api.fetchMyCertificateOptions).mockResolvedValue([
        certificateOption(),
        certificateOption({ id: CHARACTER_ID, locale: "ur" }),
      ]);
      const { user } = await openRequest();

      const select = await screen.findByRole("combobox", { name: "Certificate" });
      await waitFor(() => {
        expect(select).toBeEnabled();
      });
      await user.click(select);

      expect((await screen.findAllByRole("option")).map((option) => option.textContent)).toEqual([
        "Bonafide certificate",
        "Bonafide certificate (Urdu)",
      ]);
    });
  });
});
