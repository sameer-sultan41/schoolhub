import { ApiError } from "@schoolhub/api-client";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { queryKeys } from "@/lib/query-client";
import { Services, type DesignationRecord } from "@/services";
import { structurePage } from "@/services/modules/school-organization/__tests__/structure-fixtures";
import { buildUser, renderWithClient, setUrl } from "@/test-utils";

import { DesignationsSection } from "../designations-section";

jest.mock("next/navigation", () => {
  const testUtils = jest.requireActual<{ createNavigationMock: () => unknown }>("@/test-utils");
  return testUtils.createNavigationMock();
});

jest.mock("sonner", () => ({
  toast: { success: jest.fn(), error: jest.fn(), warning: jest.fn() },
}));

jest.mock("@/services", () => ({
  ApiError: jest.requireActual<{ ApiError: unknown }>("@schoolhub/api-client").ApiError,
  Services: {
    auth: { fetchCurrentUser: jest.fn() },
    designations: {
      fetchDesignationPage: jest.fn(),
      createDesignation: jest.fn(),
      updateDesignation: jest.fn(),
      deleteDesignation: jest.fn(),
    },
  },
}));

const api = Services.designations as jest.Mocked<typeof Services.designations>;
const mockFetchCurrentUser = Services.auth.fetchCurrentUser as jest.MockedFunction<
  typeof Services.auth.fetchCurrentUser
>;

const IN_USE =
  "This designation is on a staff record, so it cannot be removed. Deactivate it instead.";

function designation(overrides: Partial<DesignationRecord> = {}): DesignationRecord {
  return {
    id: "3f0c8a52-6c1e-4f0a-9d53-2b7f1f6f0a11",
    name: "Senior Teacher",
    code: "SR-TCH",
    description: "Leads a subject",
    level: 2,
    is_active: true,
    created_at: "2026-08-01T00:00:00Z",
    updated_at: "2026-08-01T00:00:00Z",
    ...overrides,
  };
}

function renderSection() {
  const { queryClient } = renderWithClient(<DesignationsSection />);
  return { user: userEvent.setup(), invalidate: jest.spyOn(queryClient, "invalidateQueries") };
}

describe("designations section", () => {
  beforeEach(() => {
    setUrl("/school/designations");
    // Only the services: `resetAllMocks` would also drop jest.setup's `matchMedia`.
    for (const fn of Object.values(api)) (fn as jest.Mock).mockReset();
    mockFetchCurrentUser.mockResolvedValue(
      buildUser([
        "staff.designation.view",
        "staff.designation.create",
        "staff.designation.update",
        "staff.designation.delete",
      ]),
    );
    api.fetchDesignationPage.mockResolvedValue(
      structurePage([
        designation(),
        designation({ id: "2b3c", name: "Monitor", code: null, description: null, level: null }),
      ]),
    );
  });

  it("lists each designation, with a dash for what is not set", async () => {
    renderSection();

    const senior = await screen.findByRole("row", { name: /Senior Teacher/ });
    expect(within(senior).getByText("SR-TCH")).toBeInTheDocument();
    expect(within(senior).getByText("Leads a subject")).toBeInTheDocument();
    expect(within(screen.getByRole("row", { name: /Monitor/ })).getAllByText("—")).toHaveLength(3);
  });

  it("asks the server for inactive ones when the link says so", async () => {
    setUrl("/school/designations?status=inactive");
    renderSection();

    await screen.findByRole("row", { name: /Senior Teacher/ });
    expect(api.fetchDesignationPage).toHaveBeenCalledWith(
      expect.objectContaining({ isActive: false, ordering: "name" }),
    );
  });

  it("adds one, and refreshes every screen that shows designations", async () => {
    api.createDesignation.mockResolvedValue(designation());
    const { user, invalidate } = renderSection();

    await user.click(await screen.findByRole("button", { name: "Add designation" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText("Name"), "Coordinator");
    await user.type(within(dialog).getByLabelText("Level"), "3");
    await user.click(within(dialog).getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    expect(api.createDesignation).toHaveBeenCalledWith({
      name: "Coordinator",
      code: null,
      description: null,
      level: 3,
      is_active: true,
    });
    for (const queryModule of ["staff", "dashboard", "hr-reports"]) {
      expect(invalidate).toHaveBeenCalledWith({ queryKey: queryKeys.module(queryModule) });
    }
  });

  it("refuses a level that is not a whole number before sending", async () => {
    const { user } = renderSection();

    await user.click(await screen.findByRole("button", { name: "Add designation" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText("Name"), "Coordinator");
    await user.type(within(dialog).getByLabelText("Level"), "1.5");
    await user.click(within(dialog).getByRole("button", { name: "Save" }));

    expect(
      await within(dialog).findByText("Enter a whole number from 1 to 32,767."),
    ).toBeInTheDocument();
    expect(api.createDesignation).not.toHaveBeenCalled();
  });

  it("sends only what an edit changed, with cleared fields as null", async () => {
    api.updateDesignation.mockResolvedValue(designation({ is_active: false }));
    const { user } = renderSection();

    await user.click(await screen.findByRole("button", { name: "Edit Senior Teacher" }));
    const dialog = await screen.findByRole("dialog");
    for (const label of ["Code", "Level", "Description"]) {
      await user.clear(within(dialog).getByLabelText(label));
    }
    await user.click(within(dialog).getByRole("switch", { name: "Active" }));
    await user.click(within(dialog).getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(api.updateDesignation).toHaveBeenCalledWith(designation().id, {
        code: null,
        description: null,
        level: null,
        is_active: false,
      });
    });
  });

  it("says why one in use can't be removed, then removes it once it can be", async () => {
    api.deleteDesignation.mockRejectedValueOnce(
      new ApiError({
        code: "domain_rule_violation",
        message: IN_USE,
        status: 422,
        url: "/designations",
        details: [{ field: "non_field", issue: IN_USE }],
      }),
    );
    api.deleteDesignation.mockResolvedValueOnce(undefined);
    const { user, invalidate } = renderSection();

    await user.click(await screen.findByRole("button", { name: "Remove Senior Teacher" }));
    const dialog = await screen.findByRole("alertdialog");
    await user.click(within(dialog).getByRole("button", { name: "Remove" }));
    expect(await within(dialog).findByText(IN_USE)).toBeInTheDocument();

    await user.click(within(dialog).getByRole("button", { name: "Remove" }));
    await waitFor(() => {
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: queryKeys.module("staff") });
  });

  it("offers no write to a viewer without the keys", async () => {
    mockFetchCurrentUser.mockResolvedValue(buildUser(["staff.designation.view"]));
    renderSection();

    await screen.findByRole("row", { name: /Senior Teacher/ });
    expect(screen.queryByRole("button", { name: "Add designation" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^(Edit|Remove) / })).not.toBeInTheDocument();
  });

  it("says so when the staff module is off", async () => {
    api.fetchDesignationPage.mockRejectedValue(
      new ApiError({
        code: "module_disabled",
        message: "Module disabled.",
        status: 403,
        url: "/designations",
        details: [],
      }),
    );
    renderSection();

    expect(
      await screen.findByText("This feature is not enabled for your school."),
    ).toBeInTheDocument();
  });
});
