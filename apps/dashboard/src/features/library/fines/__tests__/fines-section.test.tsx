import { QueryClient } from "@tanstack/react-query";
import { screen, waitFor, within } from "@testing-library/react";

import {
  asUser,
  fill,
  LIBRARIAN_KEYS,
  PRINCIPAL_FINE_KEYS,
  stubCirculationReads,
} from "@/features/library/__tests__/library-test-support";
import { renderSection } from "@/features/library/__tests__/library-section-render";
import { Services, type StaffLibraryFineRecord } from "@/services";
import {
  accruingFine,
  conflictError,
  FINE_ID,
  fineRecord,
  forbiddenError,
  networkError,
  serverError,
  STUDENT_ID,
} from "@/services/modules/library/__tests__/library-fixtures";
import { lastArg, mocked, numberedPage, pick, urlParam } from "@/test-fixtures/list-screen";
import { USER_LOADED } from "@/test-fixtures/user-loaded";
import { setUrl } from "@/test-utils";

import { FinesSection } from "../fines-section";

jest.mock("next/navigation", () => {
  const testUtils = jest.requireActual<{ createNavigationMock: () => unknown }>("@/test-utils");
  return testUtils.createNavigationMock();
});

jest.mock("sonner", () => ({
  toast: { success: jest.fn(), error: jest.fn(), warning: jest.fn() },
}));

jest.mock("@/services", () => {
  const mocks = jest.requireActual<{ libraryServicesMock: () => unknown }>(
    "@/features/library/__tests__/library-services-mock",
  );
  return mocks.libraryServicesMock();
});

const fines = Services.libraryFines;
const EDIT = "Edit amount for Pride and Prejudice, Ayesha Khan";
const POST = "Post fine for Pride and Prejudice, Ayesha Khan";
const WAIVE = "Waive fine for Pride and Prejudice, Ayesha Khan";
/** `buildUser`'s own id. */
const VIEWER_ID = "user-1";

const listed = (fine: StaffLibraryFineRecord) => {
  mocked(fines.fetchStaffFinePage).mockResolvedValue(numberedPage([fine]));
};

describe("library fines", () => {
  beforeEach(() => {
    setUrl("/library/fines");
    asUser(...LIBRARIAN_KEYS);
    stubCirculationReads();
  });

  it("keeps the status and type filters in the URL", async () => {
    const user = renderSection(<FinesSection />);
    await screen.findByText("Pride and Prejudice");

    await pick(user, "Fine status", "Posted");
    await pick(user, "Fine type", "Lost book");

    expect([urlParam("status"), urlParam("type")]).toEqual(["posted", "lost"]);
    await waitFor(() => {
      expect(lastArg(mocked(fines.fetchStaffFinePage))).toMatchObject({
        status: "posted",
        fineType: "lost",
      });
    });
  });

  it("changes a pending fine's amount, sending it as typed", async () => {
    const user = renderSection(<FinesSection />);
    await user.click(await screen.findByRole("button", { name: EDIT }));
    const dialog = await screen.findByRole("dialog", { name: "Fine for Ayesha Khan" });
    expect(within(dialog).getByLabelText("Amount")).toHaveValue("250.00");

    await fill(user, dialog, "Amount", "0");
    await user.click(within(dialog).getByRole("button", { name: "Save amount" }));
    expect(await within(dialog).findByText(/Enter an amount above 0/)).toBeInTheDocument();
    expect(fines.updateFineAmount).not.toHaveBeenCalled();

    await fill(user, dialog, "Amount", "300.10");
    await user.click(within(dialog).getByRole("button", { name: "Save amount" }));

    await waitFor(() => {
      expect(fines.updateFineAmount).toHaveBeenCalledWith(FINE_ID, "300.10");
    });
  });

  it("a failed save keeps the typed amount", async () => {
    mocked(fines.updateFineAmount).mockRejectedValue(serverError());
    const user = renderSection(<FinesSection />);
    await user.click(await screen.findByRole("button", { name: EDIT }));
    const dialog = await screen.findByRole("dialog");

    await fill(user, dialog, "Amount", "300");
    await user.click(within(dialog).getByRole("button", { name: "Save amount" }));

    expect(await within(dialog).findByRole("alert")).toBeInTheDocument();
    expect(within(dialog).getByLabelText("Amount")).toHaveValue("300");
  });

  it("posts a fine, keeping its key for the retry after no answer", async () => {
    mocked(fines.postFine)
      .mockRejectedValueOnce(networkError())
      .mockResolvedValueOnce(fineRecord({ status: "posted" }));
    const user = renderSection(<FinesSection />);
    await user.click(await screen.findByRole("button", { name: POST }));
    const dialog = await screen.findByRole("alertdialog");

    await user.click(within(dialog).getByRole("button", { name: "Post" }));
    await within(dialog).findByText(/could not reach the server/);
    await user.click(within(dialog).getByRole("button", { name: "Post" }));

    await waitFor(() => {
      expect(fines.postFine).toHaveBeenCalledTimes(2);
    });
    const [first, second] = mocked(fines.postFine).mock.calls;
    expect(first?.[0]).toBe(FINE_ID);
    expect(second).toEqual(first);
  });

  it("a posted fine refreshes the fees fines and the student's statement", async () => {
    const invalidate = jest.spyOn(QueryClient.prototype, "invalidateQueries");
    mocked(fines.postFine).mockResolvedValue(fineRecord({ status: "posted" }));
    const user = renderSection(<FinesSection />);
    await user.click(await screen.findByRole("button", { name: POST }));

    await user.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Post" }),
    );

    await waitFor(() => {
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    });
    for (const queryModule of ["library", "fines", "finance-reports"]) {
      expect(invalidate).toHaveBeenCalledWith({ queryKey: [queryModule] });
    }
  });

  it("an overdue fine can't be changed or posted while its book is out, and says why", async () => {
    listed(accruingFine());
    renderSection(<FinesSection />);

    for (const name of [EDIT, POST]) {
      const button = await screen.findByRole("button", { name });
      expect(button).toBeDisabled();
      expect(button).toHaveAccessibleDescription(/once the book is returned or marked lost/);
    }
  });

  it("an overdue fine can be posted once its book is back", async () => {
    listed({ ...accruingFine(), loan_status: "returned" });
    renderSection(<FinesSection />);

    expect(await screen.findByRole("button", { name: POST })).toBeEnabled();
    expect(screen.queryByText(/Not final yet/)).not.toBeInTheDocument();
  });

  it("a fine with no amount can't be posted until it has one, and says why", async () => {
    listed(fineRecord({ amount: "0.00" }));
    renderSection(<FinesSection />);

    const post = await screen.findByRole("button", { name: POST });
    expect(post).toBeDisabled();
    expect(post).toHaveAccessibleDescription("No amount yet. Set one to post this fine.");
    expect(screen.getByRole("button", { name: EDIT })).toBeEnabled();
  });

  it("hides Post without library.fine.create and Edit without library.fine.update", async () => {
    asUser("library.fine.view", "library.fine.update");
    renderSection(<FinesSection />);

    expect(await screen.findByRole("button", { name: EDIT })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: POST })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: WAIVE })).not.toBeInTheDocument();
  });

  it("only looks for a viewer with no fine action", async () => {
    asUser("library.fine.view");
    renderSection(<FinesSection />);

    await screen.findByText("Pride and Prejudice");
    await screen.findByText(USER_LOADED);
    for (const name of [EDIT, POST, WAIVE]) {
      expect(screen.queryByRole("button", { name })).not.toBeInTheDocument();
    }
  });
});

describe("waiving a library fine", () => {
  beforeEach(() => {
    setUrl("/library/fines");
    asUser(...PRINCIPAL_FINE_KEYS);
    stubCirculationReads();
  });

  async function waive(reason: string) {
    const user = renderSection(<FinesSection />);
    await user.click(await screen.findByRole("button", { name: WAIVE }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText("Reason"), reason);
    await user.click(within(dialog).getByRole("button", { name: "Waive" }));
    return dialog;
  }

  it("sends the reason", async () => {
    await waive("First offence");

    await waitFor(() => {
      expect(fines.waiveFine).toHaveBeenCalledWith(FINE_ID, "First offence");
    });
  });

  it("waive hidden from the assessor", async () => {
    asUser(...PRINCIPAL_FINE_KEYS, "library.fine.create");
    listed(fineRecord({ assessed_by_id: VIEWER_ID }));
    renderSection(<FinesSection />);

    // Post shows once the viewer has loaded, so Waive had its chance to.
    expect(await screen.findByRole("button", { name: POST })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: WAIVE })).not.toBeInTheDocument();
  });

  it("an overdue fine can't be waived while its book is out", async () => {
    listed(accruingFine());
    renderSection(<FinesSection />);

    const button = await screen.findByRole("button", { name: WAIVE });
    expect(button).toBeDisabled();
    expect(button).toHaveAccessibleDescription(/waived once the book is returned or marked lost/);
  });

  it.each([
    [
      "the viewer set the amount",
      forbiddenError("You set this fine's amount, so someone else must waive it."),
    ],
    [
      "the book is still out",
      conflictError("This fine is not final yet. Wait until the book is returned or marked lost."),
    ],
  ])("shows the server's own refusal when %s, keeping the reason", async (_case, refusal) => {
    mocked(fines.waiveFine).mockRejectedValue(refusal);
    const dialog = await waive("First offence");

    expect(await within(dialog).findByText(refusal.message)).toBeInTheDocument();
    expect(within(dialog).getByLabelText("Reason")).toHaveValue("First offence");
  });
});

describe("a posted library fine", () => {
  const LINK = "View in fees: Ayesha Khan";

  beforeEach(() => {
    setUrl("/library/fines");
    stubCirculationReads();
    listed(fineRecord({ status: "posted", posted_fine_id: "fees-fine-1" }));
  });

  it("posted fine links to fees", async () => {
    asUser("library.fine.view", "fees.fine.view", "fees.invoice.view");
    renderSection(<FinesSection />);

    expect(await screen.findByRole("link", { name: LINK })).toHaveAttribute(
      "href",
      `/fees/grants?tab=fines&student=${STUDENT_ID}`,
    );
  });

  it("links to the statement for a viewer who can open only that", async () => {
    asUser("library.fine.view", "fees.invoice.view");
    renderSection(<FinesSection />);

    expect(await screen.findByRole("link", { name: LINK })).toHaveAttribute(
      "href",
      expect.stringContaining(STUDENT_ID),
    );
  });

  it("has no link or action for a viewer with no fees key", async () => {
    asUser(...LIBRARIAN_KEYS);
    renderSection(<FinesSection />);

    await screen.findByText("Pride and Prejudice");
    await screen.findByText(USER_LOADED);
    expect(screen.queryByRole("link", { name: LINK })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: POST })).not.toBeInTheDocument();
  });
});
