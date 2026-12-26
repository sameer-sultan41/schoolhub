import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { toast } from "sonner";

import { todayIsoDate } from "@/lib/helpers";
import { queryKeys } from "@/lib/query-client";
import { Services } from "@/services";
import { EXPENSES_QUERY_MODULE } from "@/services/modules/expenses/expenses-constant";
import { mocked, numberedPage } from "@/test-fixtures/list-screen";
import { EXPENSE_CATEGORY_ID, MAINTENANCE_ID, maintenanceRecord } from "@/test-fixtures/transport";

import { heldReply, pickIn } from "../../__tests__/rides-test-support";
import {
  refusal,
  renderTransportWithClient,
  stubTransport,
} from "../../__tests__/transport-test-support";
import { MaintenanceSection } from "../maintenance-section";

jest.mock("next/navigation", () =>
  jest
    .requireActual<{ createNavigationMock: () => unknown }>("@/test-utils")
    .createNavigationMock(),
);

jest.mock("sonner", () => ({
  toast: { success: jest.fn(), error: jest.fn(), warning: jest.fn() },
}));

jest.mock("@/services", () =>
  jest
    .requireActual<{
      transportServicesMock: () => unknown;
    }>("../../__tests__/transport-services-mock")
    .transportServicesMock(),
);

const service = Services.vehicleMaintenance;
const fetchPage = mocked(service.fetchMaintenancePage);
const completeMaintenance = mocked(service.completeMaintenance);
const fetchCategories = mocked(service.fetchMaintenanceExpenseCategories);

const today = todayIsoDate();
const EXPENSE_ID = "90909090-0000-4000-8000-000000000001";
const EXPENSES_KEY = queryKeys.module(EXPENSES_QUERY_MODULE);
const FINANCE_NEEDS = "Finance needs this to record the cost.";

/** Opens the completion form and waits until it knows whether finance is on. */
async function openCompletion() {
  const { user, queryClient } = await renderTransportWithClient(<MaintenanceSection />);
  const invalidate = jest.spyOn(queryClient, "invalidateQueries");
  await user.click(await screen.findByRole("button", { name: "Complete LEB-1234's maintenance" }));
  const dialog = await screen.findByRole("dialog", { name: "Complete LEB-1234's maintenance" });
  await waitFor(() => {
    expect(fetchCategories).toHaveBeenCalled();
  });
  const submit = within(dialog).getByRole("button", { name: "Complete work" });
  return { user, dialog, submit, invalidate };
}

describe("completing maintenance", () => {
  beforeEach(() => {
    stubTransport(
      "/transport/maintenance",
      "transport.maintenance.view",
      "transport.maintenance.update",
    );
    fetchPage.mockResolvedValue(numberedPage([maintenanceRecord()]));
    fetchCategories.mockResolvedValue({
      financeEnabled: true,
      categories: [{ id: EXPENSE_CATEGORY_ID, code: "REPAIRS", name: "Vehicle repairs" }],
    });
    completeMaintenance.mockResolvedValue(maintenanceRecord({ status: "completed" }));
  });

  it("asks nothing for finance when there was no cost", async () => {
    const { user, dialog, submit, invalidate } = await openCompletion();
    expect(within(dialog).queryByLabelText("Tax")).not.toBeInTheDocument();

    await user.click(submit);

    await waitFor(() => {
      expect(completeMaintenance).toHaveBeenCalledWith(
        MAINTENANCE_ID,
        { performed_on: today },
        expect.any(String),
      );
    });
    expect(toast.success).toHaveBeenCalledWith("LEB-1234's maintenance is completed.");
    expect(invalidate).not.toHaveBeenCalledWith({ queryKey: EXPENSES_KEY });
  });

  it("sends the cost with its category, tax and payment method", async () => {
    completeMaintenance.mockResolvedValue(
      maintenanceRecord({ status: "completed", cost: "5000.00", expense_id: EXPENSE_ID }),
    );
    const { user, dialog, submit, invalidate } = await openCompletion();
    await user.type(within(dialog).getByLabelText("Cost"), "5000");
    await user.type(await within(dialog).findByLabelText("Tax"), "0");
    await user.type(within(dialog).getByLabelText("Odometer (km)"), "0");
    await pickIn(user, dialog, "Paid by", "Cash");
    await pickIn(user, dialog, "Expense category", "Vehicle repairs");

    await user.click(submit);

    await waitFor(() => {
      expect(completeMaintenance).toHaveBeenCalledWith(
        MAINTENANCE_ID,
        {
          performed_on: today,
          odometer_km: 0,
          cost: "5000",
          tax_amount: "0",
          payment_method: "cash",
          expense_category_id: EXPENSE_CATEGORY_ID,
        },
        expect.any(String),
      );
    });
    expect(toast.success).toHaveBeenCalledWith(
      "LEB-1234's maintenance is completed. Its cost is waiting for finance to approve it.",
    );
    expect(invalidate).toHaveBeenCalledWith({ queryKey: EXPENSES_KEY });
  });

  it("does not ask finance's fields while finance is off, and says the cost was not sent", async () => {
    fetchCategories.mockResolvedValue({ financeEnabled: false, categories: [] });
    completeMaintenance.mockResolvedValue(
      maintenanceRecord({ status: "completed", cost: "5000.00" }),
    );
    const { user, dialog, submit } = await openCompletion();
    await user.type(within(dialog).getByLabelText("Cost"), "5000");

    expect(
      await within(dialog).findByText(
        "Finance is off, so it can't be given this cost. It is kept on this record.",
      ),
    ).toBeInTheDocument();
    expect(within(dialog).queryByLabelText("Tax")).not.toBeInTheDocument();
    await user.click(submit);

    await waitFor(() => {
      expect(toast.warning).toHaveBeenCalledWith(
        "LEB-1234's maintenance is completed. Its cost was not sent, because finance is off.",
      );
    });
    expect(completeMaintenance.mock.calls[0]?.[1]).toEqual({ performed_on: today, cost: "5000" });
    expect(toast.success).not.toHaveBeenCalled();
  });

  it("takes no cost while finance has no active category, but completes without one", async () => {
    fetchCategories.mockResolvedValue({ financeEnabled: true, categories: [] });
    const { user, dialog, submit } = await openCompletion();
    await user.type(within(dialog).getByLabelText("Cost"), "5000");

    expect(
      await within(dialog).findByText(
        "Finance has no active expense category, so this cost can't be recorded. Add one in finance first, or complete the work without a cost.",
      ),
    ).toBeInTheDocument();
    expect(within(dialog).queryByLabelText("Tax")).not.toBeInTheDocument();
    expect(submit).toBeDisabled();

    await user.clear(within(dialog).getByLabelText("Cost"));
    await user.click(submit);

    await waitFor(() => {
      expect(completeMaintenance).toHaveBeenCalledWith(
        MAINTENANCE_ID,
        { performed_on: today },
        expect.any(String),
      );
    });
  });

  it("still asks finance's fields when the categories cannot be loaded, and says so", async () => {
    fetchCategories.mockRejectedValue(new Error("down"));
    const { user, dialog } = await openCompletion();
    await user.type(within(dialog).getByLabelText("Cost"), "5000");

    expect(await within(dialog).findByLabelText("Tax")).toBeInTheDocument();
    expect(
      await within(dialog).findByText("The expense categories couldn't be loaded."),
    ).toBeInTheDocument();
  });

  it.each([
    ["Tax", "tax_amount", FINANCE_NEEDS],
    ["Paid by", "payment_method", FINANCE_NEEDS],
    ["Expense category", "expense_category_id", FINANCE_NEEDS],
    ["Cost", "cost", "Enter the cost this tax belongs to."],
    ["Done on", "performed_on", "This date cannot be after today."],
    ["First day off the road", "down_from", "Give the first day off the road as well."],
    [
      "Last day off the road",
      "down_until",
      "The last day off the road cannot be before the first.",
    ],
    ["Odometer (km)", "odometer_km", "This does not fit the 98000 km read on 2026-11-01."],
  ])("puts a refusal under %s and reads the list again", async (label, field, issue) => {
    completeMaintenance.mockRejectedValue(refusal(field, issue));
    const { user, dialog, submit } = await openCompletion();
    await user.type(within(dialog).getByLabelText("Cost"), "5000");
    await within(dialog).findByLabelText("Tax");
    const reads = fetchPage.mock.calls.length;

    await user.click(submit);

    expect(await within(dialog).findByText(issue)).toBeInTheDocument();
    expect(within(dialog).getByLabelText(label)).toBeInvalid();
    expect(toast.success).not.toHaveBeenCalled();
    await waitFor(() => {
      expect(fetchPage.mock.calls.length).toBeGreaterThan(reads);
    });
  });

  it("shows a refusal of a field it does not ask as the form's message", async () => {
    completeMaintenance.mockRejectedValue(refusal("payment_method", FINANCE_NEEDS));
    const { user, dialog, submit } = await openCompletion();

    await user.click(submit);

    expect(await within(dialog).findByText(FINANCE_NEEDS)).toBeInTheDocument();
  });

  it("completes once, with one key, though the button is clicked twice", async () => {
    const reply = heldReply(maintenanceRecord({ status: "completed" }));
    completeMaintenance.mockReturnValue(reply.pending);
    const { user, submit } = await openCompletion();
    const reads = fetchPage.mock.calls.length;

    await user.dblClick(submit);
    reply.finish();

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    expect(completeMaintenance).toHaveBeenCalledTimes(1);
    await waitFor(() => {
      expect(fetchPage.mock.calls.length).toBeGreaterThan(reads);
    });
  });

  it("retries with the same key, and takes a new one once the form changes", async () => {
    completeMaintenance.mockRejectedValue(new Error("offline"));
    const { user, dialog, submit } = await openCompletion();
    const send = async (times: number) => {
      await user.click(submit);
      await waitFor(() => {
        expect(completeMaintenance).toHaveBeenCalledTimes(times);
      });
      await waitFor(() => {
        expect(submit).toBeEnabled();
      });
    };

    await send(1);
    await send(2);
    fireEvent.change(within(dialog).getByLabelText("Odometer (km)"), { target: { value: "9" } });
    await send(3);

    const keys = completeMaintenance.mock.calls.map(([, , key]) => key);
    expect(keys[1]).toBe(keys[0]);
    expect(keys[2]).not.toBe(keys[0]);
  });
});
