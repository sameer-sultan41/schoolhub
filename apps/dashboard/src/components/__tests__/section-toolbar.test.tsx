import type { AuthenticatedUser } from "@schoolhub/types";
import { act, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { SectionToolbar } from "@/components/section-toolbar";
import { buildUser, renderWithProviders } from "@/test-utils";

const mockUseCurrentUser = jest.fn<{ data: AuthenticatedUser | undefined }, []>();
jest.mock("@/hooks/use-current-user", () => ({
  useCurrentUser: () => mockUseCurrentUser(),
}));

// The toolbar's heading resolves its title from the page's path, which is null outside the router.
jest.mock("next/navigation", () => ({ usePathname: () => "/inventory/stock" }));

type OnOpenChange = (open: boolean) => void;

/** The toolbar over a dialog that only hands out the `onOpenChange` of its opening. */
function renderToolbar() {
  mockUseCurrentUser.mockReturnValue({ data: buildUser(["inventory.stock-item.create"]) });
  let latest: OnOpenChange = () => undefined;
  renderWithProviders(
    <SectionToolbar
      title="Stock"
      description="Supplies"
      addLabel="New item"
      createKey="inventory.stock-item.create"
      renderAddDialog={(onOpenChange) => {
        latest = onOpenChange;
        return <p>The form</p>;
      }}
    />,
  );
  const user = userEvent.setup();
  return async () => {
    await user.click(screen.getByRole("button", { name: "New item" }));
    expect(screen.getByText("The form")).toBeInTheDocument();
    return latest;
  };
}

const change = (onOpenChange: OnOpenChange, open: boolean) => {
  act(() => {
    onOpenChange(open);
  });
};

describe("SectionToolbar's add dialog", () => {
  it("opens, stays open, and closes through its own onOpenChange", async () => {
    const open = renderToolbar();
    const onOpenChange = await open();
    change(onOpenChange, true);
    expect(screen.getByText("The form")).toBeInTheDocument();

    change(onOpenChange, false);

    expect(screen.queryByText("The form")).not.toBeInTheDocument();
  });

  it("is not closed by a dialog that was closed before it opened", async () => {
    const open = renderToolbar();
    const earlier = await open();
    change(earlier, false);
    const current = await open();
    change(earlier, false);
    expect(screen.getByText("The form")).toBeInTheDocument();

    change(current, false);

    expect(screen.queryByText("The form")).not.toBeInTheDocument();
  });
});
