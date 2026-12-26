import { useState } from "react";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import type { ChainStepFormValue } from "@/lib/approval-chain";
import { renderWithProviders } from "@/test-utils";

import { ChainEditor, type ChainEditorProps } from "../chain-editor";

const ROLE_ID = "77777777-aaaa-4bbb-8ccc-000000000001";
const ROLES = [{ id: ROLE_ID, name: "Principal" }];

const onChange = jest.fn();

type EditorOptions = Partial<
  Pick<ChainEditorProps, "rolesUnavailable" | "rolesHidden" | "allowReportsTo" | "reportsToNote">
>;

/** The editor with its own state, so a change re-renders it as a form field would. */
function Controlled({
  initial,
  allowReportsTo = true,
  ...options
}: EditorOptions & { initial: ChainStepFormValue[] }) {
  const [steps, setSteps] = useState(initial);
  return (
    <ChainEditor
      value={steps}
      onChange={(next) => {
        onChange(next);
        setSteps(next);
      }}
      roles={ROLES}
      allowReportsTo={allowReportsTo}
      {...options}
    />
  );
}

function renderEditor(initial: ChainStepFormValue[], options: EditorOptions = {}) {
  renderWithProviders(<Controlled initial={initial} {...options} />);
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
    renderEditor([{ kind: "role", role_id: "" }], { rolesUnavailable: true });

    expect(
      screen.getByText("The roles couldn't be loaded, so a role step can't be chosen."),
    ).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "Step 1 role" })).toBeDisabled();
  });

  it("says a role's name is hidden, and offers no new role step, to a viewer who can't read roles", async () => {
    const user = renderEditor([{ kind: "role", role_id: ROLE_ID }], { rolesHidden: true });

    const role = screen.getByRole("combobox", { name: "Step 1 role" });
    expect(role).toHaveTextContent("You can't see this role's name");
    expect(role).toBeDisabled();
    expect(screen.queryByText(/couldn't be loaded/)).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Add step" }));
    expect(onChange).toHaveBeenLastCalledWith([
      { kind: "role", role_id: ROLE_ID },
      { kind: "any", role_id: "" },
    ]);

    await user.click(screen.getByRole("combobox", { name: "Step 2 approver" }));
    expect(await screen.findByRole("option", { name: "Any approver" })).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: "A role" })).not.toBeInTheDocument();
  });

  it("does not offer Their manager where the subject has no manager", async () => {
    const user = renderEditor([{ kind: "any", role_id: "" }], { allowReportsTo: false });

    await user.click(screen.getByRole("combobox", { name: "Step 1 approver" }));

    expect(await screen.findByRole("option", { name: "A role" })).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: "Their manager" })).not.toBeInTheDocument();
  });

  it("reports a stored Their manager step that is not allowed, and keeps it", async () => {
    const user = renderEditor(
      [
        { kind: "reports_to", role_id: "" },
        { kind: "any", role_id: "" },
      ],
      { allowReportsTo: false, reportsToNote: "A note" },
    );
    const first = screen.getByRole("combobox", { name: "Step 1 approver" });

    expect(within(steps()).getAllByRole("listitem")).toHaveLength(2);
    expect(onChange).not.toHaveBeenCalled();
    expect(first).toHaveTextContent("Their manager");
    expect(first).toBeInvalid();
    expect(first).toHaveAccessibleDescription(/“Their manager” can't approve in this chain/);
    expect(screen.queryByText("A note")).not.toBeInTheDocument();

    // It can be replaced, not chosen again.
    await user.click(first);
    expect(await screen.findByRole("option", { name: "Their manager" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    await user.click(screen.getByRole("option", { name: "Any approver" }));
    expect(onChange).toHaveBeenLastCalledWith([
      { kind: "any", role_id: "" },
      { kind: "any", role_id: "" },
    ]);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("shows the caller's note only with a Their manager step", async () => {
    const user = renderEditor([{ kind: "reports_to", role_id: "" }], { reportsToNote: "A note" });
    const first = screen.getByRole("combobox", { name: "Step 1 approver" });

    expect(first).toHaveAccessibleDescription("A note");
    expect(first).toBeValid();

    await user.click(first);
    await user.click(await screen.findByRole("option", { name: "Any approver" }));
    expect(screen.queryByText("A note")).not.toBeInTheDocument();
  });
});
