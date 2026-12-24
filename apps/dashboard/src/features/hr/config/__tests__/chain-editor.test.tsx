import { useState } from "react";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import type { ChainStepFormValue } from "@/services";
import { renderWithProviders } from "@/test-utils";

import { ChainEditor } from "@/features/hr/config/chain-editor/chain-editor";

const ROLE_ID = "77777777-aaaa-4bbb-8ccc-000000000001";
const ROLES = [{ id: ROLE_ID, name: "Principal" }];

const onChange = jest.fn();

/** The editor with its own state, so a change re-renders it as a form field would. */
function Controlled({
  initial,
  rolesUnavailable,
}: {
  initial: ChainStepFormValue[];
  rolesUnavailable?: boolean;
}) {
  const [steps, setSteps] = useState(initial);
  return (
    <ChainEditor
      value={steps}
      onChange={(next) => {
        onChange(next);
        setSteps(next);
      }}
      roles={ROLES}
      rolesUnavailable={rolesUnavailable}
    />
  );
}

function renderEditor(initial: ChainStepFormValue[], rolesUnavailable?: boolean) {
  renderWithProviders(<Controlled initial={initial} rolesUnavailable={rolesUnavailable} />);
  return userEvent.setup();
}

const steps = () => screen.getByRole("list", { name: "Approval steps, in order" });

describe("ChainEditor", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it("chain editor blocks reports_to below first", async () => {
    const user = renderEditor([
      { kind: "reports_to", role_id: "" },
      { kind: "role", role_id: ROLE_ID },
    ]);

    // No move can put Their manager below the first step.
    expect(screen.getByRole("button", { name: "Move step 1 down" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Move step 2 up" })).toBeDisabled();

    // Only the first step offers Their manager.
    await user.click(screen.getByRole("combobox", { name: "Step 2 approver" }));
    expect(await screen.findByRole("option", { name: "Any approver" })).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: "Their manager" })).not.toBeInTheDocument();
    await user.keyboard("{Escape}");

    await user.click(screen.getByRole("combobox", { name: "Step 1 approver" }));
    expect(await screen.findByRole("option", { name: "Their manager" })).toBeInTheDocument();
  });

  it("reorders role steps and picks a role by id", async () => {
    const user = renderEditor([
      { kind: "any", role_id: "" },
      { kind: "role", role_id: "" },
    ]);

    await user.click(screen.getByRole("button", { name: "Move step 2 up" }));
    expect(onChange).toHaveBeenLastCalledWith([
      { kind: "role", role_id: "" },
      { kind: "any", role_id: "" },
    ]);

    await user.click(screen.getByRole("combobox", { name: "Step 1 role" }));
    await user.click(await screen.findByRole("option", { name: "Principal" }));
    expect(onChange).toHaveBeenLastCalledWith([
      { kind: "role", role_id: ROLE_ID },
      { kind: "any", role_id: "" },
    ]);

    await user.click(screen.getByRole("button", { name: "Remove step 2" }));
    expect(within(steps()).getAllByRole("listitem")).toHaveLength(1);
  });

  it("adds up to five steps and no more", async () => {
    const user = renderEditor([{ kind: "any", role_id: "" }]);
    const add = screen.getByRole("button", { name: "Add step" });

    for (let i = 0; i < 4; i += 1) await user.click(add);

    expect(within(steps()).getAllByRole("listitem")).toHaveLength(5);
    expect(add).toBeDisabled();
  });

  it("says why a role step can't be chosen when the roles didn't load", () => {
    renderEditor([{ kind: "role", role_id: "" }], true);

    expect(
      screen.getByText("The roles couldn't be loaded, so a role step can't be chosen."),
    ).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "Step 1 role" })).toBeDisabled();
  });
});
