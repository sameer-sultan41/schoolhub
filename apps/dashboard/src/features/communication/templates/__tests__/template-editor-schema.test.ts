import { ApiError } from "@schoolhub/api-client";

import { createTemplateEditorSchema, undeclaredVariablesOnBody } from "../template-editor-schema";

const MESSAGES = {
  required: "required",
  nameTooLong: "name too long",
  subjectTooLong: "subject too long",
  undeclared: (names: string) => `unknown: ${names}`,
};

describe("createTemplateEditorSchema", () => {
  const email = createTemplateEditorSchema({ channel: "email", variables: ["a.b"] }, MESSAGES);
  const sms = createTemplateEditorSchema({ channel: "sms", variables: ["a.b"] }, MESSAGES);

  it("requires a subject on email and ignores it on sms", () => {
    const values = { name: "n", subject: "", body: "x", is_active: true };
    expect(email.safeParse(values).success).toBe(false);
    expect(sms.safeParse(values).success).toBe(true);
  });

  it("refuses a placeholder outside the declared set, in the subject too", () => {
    const result = email.safeParse({
      name: "n",
      subject: "{{ c }}",
      body: "{{ a.b }}",
      is_active: true,
    });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.message).toBe("unknown: c");
  });
});

describe("undeclaredVariablesOnBody", () => {
  it("puts the server's undeclared names under body and passes other errors through", () => {
    const refused = new ApiError({
      code: "domain_rule_violation",
      message: "x",
      status: 422,
      url: "/notification-templates",
      meta: { undeclared_variables: ["x.y"] },
    });
    const other = new ApiError({ code: "conflict", message: "y", status: 409, url: "/" });

    const mapped = undeclaredVariablesOnBody(refused, MESSAGES.undeclared);

    expect(mapped instanceof ApiError && mapped.fieldErrors()).toEqual({ body: "unknown: x.y" });
    expect(undeclaredVariablesOnBody(other, MESSAGES.undeclared)).toBe(other);
  });
});
