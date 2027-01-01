import { ApiError } from "@schoolhub/api-client";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { DiscountsTab } from "@/features/fees/grants/discounts-tab";
import { ScholarshipsTab } from "@/features/fees/grants/scholarships-tab";
import { USER_LOADED, UserLoaded } from "@/test-fixtures/user-loaded";
import { renderWithProviders } from "@/test-utils";
import { asUser, CURRENT_USER_ID, cursorPage } from "./fees-test-support";
import {
  approveDiscount,
  approveScholarship,
  DISCOUNT_ID,
  discountRecord,
  listDiscounts,
  listScholarships,
  rejectDiscount,
  rejectScholarship,
  SCHOLARSHIP_ID,
  scholarshipRecord,
  STAMP,
  stubGrantsServices,
} from "./grants-test-support";

jest.mock("next/navigation", () => {
  const testUtils = jest.requireActual<{ createNavigationMock: () => object }>("@/test-utils");
  return testUtils.createNavigationMock();
});

jest.mock("sonner", () => ({
  toast: { success: jest.fn(), error: jest.fn(), warning: jest.fn() },
}));

jest.mock("@/services", () =>
  jest
    .requireActual<{ feesServicesMock: () => unknown }>("./fees-services-mock")
    .feesServicesMock(),
);

const WAITING = "Someone else must approve this";

/** Each kind of grant, undecided: its tab, its calls and the text only its dialog shows. */
const KINDS = [
  {
    kind: "discount",
    Tab: DiscountsTab,
    id: DISCOUNT_ID,
    name: "Sibling discount",
    reason: "Second child enrolled",
    stub: (overrides: object = {}) => {
      listDiscounts.mockResolvedValue(
        cursorPage([
          discountRecord({
            status: "pending",
            approved_by: null,
            reason: "Second child enrolled",
            ...overrides,
          }),
        ]),
      );
    },
    list: listDiscounts,
    approve: approveDiscount,
    reject: rejectDiscount,
  },
  {
    kind: "scholarship",
    Tab: ScholarshipsTab,
    id: SCHOLARSHIP_ID,
    name: "Merit award",
    reason: "Top of the class",
    stub: (overrides: object = {}) => {
      listScholarships.mockResolvedValue(
        cursorPage([
          scholarshipRecord({
            status: "applied",
            approved_by: null,
            notes: "Top of the class",
            ...overrides,
          }),
        ]),
      );
    },
    list: listScholarships,
    approve: approveScholarship,
    reject: rejectScholarship,
  },
] as const;

describe.each(KINDS)("deciding a waiting $kind", (grant) => {
  const { Tab, id, name, reason, stub, list, approve, reject } = grant;

  beforeEach(() => {
    stubGrantsServices();
    stub();
  });

  async function renderTab() {
    renderWithProviders(
      <>
        <UserLoaded />
        <Tab />
      </>,
    );
    await screen.findByText(USER_LOADED);
    await screen.findByText(name);
    return userEvent.setup();
  }

  it("shows what is being approved, and sends the version that was read", async () => {
    approve.mockResolvedValue({} as never);
    asUser("fees.discount.view", "fees.discount.approve");
    const user = await renderTab();

    await user.click(screen.getByRole("button", { name: `Approve ${name}` }));
    const dialog = await screen.findByRole("alertdialog", { name: `Approve ${name}?` });
    expect(within(dialog).getByText(reason)).toBeInTheDocument();
    expect(within(dialog).getByText("Ayesha Khan")).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Approve" }));

    await waitFor(() => {
      expect(approve).toHaveBeenCalledWith(id, STAMP);
    });
    await waitFor(() => {
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    });
  });

  it("rejects only with a reason", async () => {
    reject.mockResolvedValue({} as never);
    asUser("fees.discount.view", "fees.discount.approve");
    const user = await renderTab();

    await user.click(screen.getByRole("button", { name: `Reject ${name}` }));
    const dialog = await screen.findByRole("dialog", { name: `Reject ${name}` });
    await user.click(within(dialog).getByRole("button", { name: "Reject" }));
    expect(await within(dialog).findByText("This field is required.")).toBeInTheDocument();
    expect(reject).not.toHaveBeenCalled();

    await user.type(within(dialog).getByLabelText("Reason"), "Not eligible");
    await user.click(within(dialog).getByRole("button", { name: "Reject" }));
    await waitFor(() => {
      expect(reject).toHaveBeenCalledWith(id, STAMP, "Not eligible");
    });
  });

  it("keeps the refusal on screen and reads the list again when it changed meanwhile", async () => {
    approve.mockRejectedValue(
      new ApiError({ status: 409, code: "conflict", message: "Conflict.", url: "/grants" }),
    );
    asUser("fees.discount.view", "fees.discount.approve");
    const user = await renderTab();
    const reads = list.mock.calls.length;

    await user.click(screen.getByRole("button", { name: `Approve ${name}` }));
    const dialog = await screen.findByRole("alertdialog");
    await user.click(within(dialog).getByRole("button", { name: "Approve" }));

    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "This changed since you opened it. Close this and check the row again.",
    );
    await waitFor(() => {
      expect(list.mock.calls.length).toBeGreaterThan(reads);
    });
  });

  it("tells the person who added it that someone else must approve", async () => {
    stub({ requested_by: CURRENT_USER_ID });
    asUser("fees.discount.view", "fees.discount.approve", "fees.scholarship.create");
    await renderTab();

    expect(screen.getByText(WAITING)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^(Approve|Reject)/ })).not.toBeInTheDocument();
  });

  it("shows why it was rejected", async () => {
    stub({ status: "rejected", decision_note: "Not on the staff list" });
    asUser("fees.discount.view");
    await renderTab();

    expect(screen.getByText("Reason: Not on the staff list")).toBeInTheDocument();
  });

  it("offers no decision without the approve key", async () => {
    asUser(
      "fees.discount.view",
      "fees.discount.create",
      "fees.discount.waive",
      "fees.scholarship.create",
    );
    await renderTab();

    expect(screen.queryByRole("button", { name: /Approve|Reject|Revoke/ })).not.toBeInTheDocument();
  });
});
