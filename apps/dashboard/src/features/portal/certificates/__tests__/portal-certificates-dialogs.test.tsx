import { act, screen, waitFor, within } from "@testing-library/react";

import { Services, type MyCertificate } from "@/services";
import {
  BONAFIDE_ID,
  certificateOption,
  CHARACTER_ID,
  myCertificate,
} from "@/services/modules/my-certificates/__tests__/my-certificates-fixtures";
import { mocked } from "@/test-fixtures/list-screen";
import { AYESHA_ID, BILAL_ID, portalDashboard } from "@/test-fixtures/portal";
import { buildUser } from "@/test-utils";

import {
  choose,
  openRequest,
  refusal,
  renderCertificates,
  renderForSwitch,
} from "./portal-certificates-test-support";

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

const api = Services.myCertificates;
const NO_FIELDS = certificateOption({ fields_to_fill: [] });
const CHARACTER = certificateOption({
  id: CHARACTER_ID,
  name: "Character certificate",
  fields_to_fill: [],
});

/** A write that stays unanswered until the test refuses it. */
function heldWrite() {
  let refuse: (reason: Error) => void = () => undefined;
  const answer = new Promise<MyCertificate>((_resolve, reject) => {
    refuse = reject;
  });
  return {
    answer,
    refuse: async (reason: Error) => {
      await act(async () => {
        refuse(reason);
        await Promise.resolve();
      });
    },
  };
}

describe("the portal's certificate dialogs", () => {
  beforeEach(() => {
    mocked(api.fetchMyCertificates).mockReset().mockResolvedValue([myCertificate()]);
    mocked(api.fetchMyCertificateOptions).mockReset().mockResolvedValue([NO_FIELDS, CHARACTER]);
    mocked(api.requestMyCertificate).mockReset();
    mocked(api.cancelMyCertificate).mockReset();
    mocked(Services.auth.fetchCurrentUser).mockResolvedValue(
      buildUser(["certificates.certificate.request"]),
    );
    mocked(Services.parentPortal.fetchPortalDashboard).mockResolvedValue(portalDashboard());
    mockUseParams.mockReturnValue({ studentId: AYESHA_ID });
  });

  it("a request can't be closed while it is sent, so its refusal is seen", async () => {
    const held = heldWrite();
    mocked(api.requestMyCertificate).mockReturnValue(held.answer);
    const { user, dialog } = await openRequest();
    await choose(user, "Bonafide certificate");
    await user.click(within(dialog).getByRole("button", { name: "Send request" }));

    await waitFor(() => {
      expect(within(dialog).getByRole("button", { name: "Cancel" })).toBeDisabled();
    });
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await user.keyboard("{Escape}");
    expect(screen.getByRole("dialog")).toBeInTheDocument();

    await held.refuse(refusal("template_id", "A request is already open."));
    expect(await within(dialog).findByText("A request is already open.")).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Cancel" })).toBeEnabled();
  });

  it("a cancellation can't be closed while it is sent, so its refusal is seen", async () => {
    const held = heldWrite();
    mocked(api.cancelMyCertificate).mockReturnValue(held.answer);
    const user = await renderCertificates();
    await user.click(
      await screen.findByRole("button", { name: "Cancel request for Bonafide certificate" }),
    );
    const dialog = await screen.findByRole("alertdialog");
    await user.click(within(dialog).getByRole("button", { name: "Cancel request" }));

    await waitFor(() => {
      expect(within(dialog).getByRole("button", { name: "Cancel" })).toBeDisabled();
    });
    await user.keyboard("{Escape}");
    expect(screen.getByRole("alertdialog")).toBeInTheDocument();

    await held.refuse(refusal("status", "The office has it."));
    expect(await within(dialog).findByText("The office has it.")).toBeInTheDocument();
  });

  it("sends one request for a double click", async () => {
    mocked(api.requestMyCertificate).mockReturnValue(heldWrite().answer);
    const { user, dialog } = await openRequest();
    await choose(user, "Bonafide certificate");

    await user.dblClick(within(dialog).getByRole("button", { name: "Send request" }));

    await waitFor(() => {
      expect(within(dialog).getByRole("button", { name: "Cancel" })).toBeDisabled();
    });
    expect(api.requestMyCertificate).toHaveBeenCalledTimes(1);
  });

  it("drops a certificate the school has withdrawn, and keeps the reason", async () => {
    const reason = "This certificate cannot be requested here.";
    mocked(api.fetchMyCertificateOptions)
      .mockResolvedValueOnce([NO_FIELDS, CHARACTER])
      .mockResolvedValue([CHARACTER]);
    mocked(api.requestMyCertificate).mockRejectedValue(refusal("template_id", reason));
    const { user, dialog } = await openRequest();
    await choose(user, "Bonafide certificate");
    await user.click(within(dialog).getByRole("button", { name: "Send request" }));

    const select = within(dialog).getByRole("combobox", { name: "Certificate" });
    await waitFor(() => {
      expect(select).toHaveTextContent("Choose a certificate");
    });
    expect(within(dialog).getByText(reason)).toBeInTheDocument();

    await user.click(select);
    const offered = (await screen.findAllByRole("option")).map((option) => option.textContent);
    expect(offered).toEqual(["Character certificate"]);
  });

  it("clears the message at the top when another certificate is picked", async () => {
    const reason = "The student already has this certificate for this session.";
    mocked(api.requestMyCertificate).mockRejectedValue(refusal("student_id", reason));
    const { user, dialog } = await openRequest();
    await choose(user, "Bonafide certificate");
    await user.click(within(dialog).getByRole("button", { name: "Send request" }));
    expect(await within(dialog).findByText(reason)).toBeInTheDocument();

    await choose(user, "Character certificate");

    expect(within(dialog).queryByText(reason)).not.toBeInTheDocument();
  });

  it("closes a request when the child changes, and asks for the new child next", async () => {
    mocked(api.requestMyCertificate).mockResolvedValue(myCertificate());
    const { user, reload } = await renderForSwitch();
    await user.click(await screen.findByRole("button", { name: "Request certificate" }));
    await choose(user, "Bonafide certificate");

    mockUseParams.mockReturnValue({ studentId: BILAL_ID });
    reload();

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    await user.click(await screen.findByRole("button", { name: "Request certificate" }));
    await choose(user, "Bonafide certificate");
    await user.click(screen.getByRole("button", { name: "Send request" }));
    await waitFor(() => {
      expect(api.requestMyCertificate).toHaveBeenCalledWith(
        expect.objectContaining({ student_id: BILAL_ID, template_id: BONAFIDE_ID }),
      );
    });
  });
});
