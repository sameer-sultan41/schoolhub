import { uuid } from "@/data/factories";
import { fail, ok, pagedList } from "../envelope";
import { ordered } from "../list";
import type { MockModule } from "../router";

/** `Enquiry`'s wire shape (`apps/api/apps/admissions/enquiries/serializers.py`). */
export interface Enquiry {
  id: string;
  admission_campaign_id: string | null;
  source: string;
  enquirer_name: string;
  phone: string;
  email: string;
  child_name: string;
  child_dob: string | null;
  class_id: string | null;
  message: string;
  status: string;
  closed_reason: string;
  handled_by: string | null;
  created_at: string;
  updated_at: string;
}

/** `Lead`'s wire shape (`apps/api/apps/admissions/leads/serializers.py`). */
export interface Lead {
  id: string;
  enquiry_id: string | null;
  admission_campaign_id: string | null;
  guardian_name: string;
  phone: string;
  email: string;
  student_name: string;
  student_dob: string | null;
  class_id: string | null;
  stage: string;
  lost_reason: string;
  assigned_to: string | null;
  lead_score: number | null;
  score_factors: unknown;
  last_contact_at: string | null;
  next_follow_up_at: string | null;
  follow_up_reminded_at: string | null;
  is_follow_up_due: boolean;
  notes: string;
  created_at: string;
  updated_at: string;
}

/** The fields of `AdmissionCampaign` the funnel screens read. */
export interface Campaign {
  id: string;
  name: string;
  campus_id: string | null;
  status: string;
  start_date: string;
  end_date: string;
  /** Empty for every class. */
  target_class_ids: string[];
  form_schema: { fields: { key: string; label: string; type: string; required?: boolean }[] };
}

/** `Application`'s wire shape, less the detail's server-computed fields. */
export interface Application {
  id: string;
  application_no: string;
  admission_campaign_id: string;
  lead_id: string | null;
  applicant_name: string;
  applicant_dob: string;
  applicant_gender: string;
  guardian_name: string;
  guardian_phone: string;
  guardian_email: string;
  class_id: string;
  campus_id: string | null;
  form_data: Record<string, unknown>;
  status: string;
  submitted_via: string;
  submitted_at: string | null;
  reviewed_by: string | null;
  review_notes: string;
  created_at: string;
  updated_at: string;
}

export function buildEnquiry(overrides: Partial<Enquiry> = {}): Enquiry {
  return {
    id: uuid(),
    admission_campaign_id: null,
    source: "walk_in",
    enquirer_name: "Sara Khan",
    phone: "+923001234567",
    email: "",
    child_name: "Ali Khan",
    child_dob: null,
    class_id: null,
    message: "",
    status: "new",
    closed_reason: "",
    handled_by: null,
    created_at: "2026-12-01T09:00:00Z",
    updated_at: "2026-12-01T09:00:00Z",
    ...overrides,
  };
}

export function buildLead(overrides: Partial<Lead> = {}): Lead {
  return {
    id: uuid(),
    enquiry_id: null,
    admission_campaign_id: null,
    guardian_name: "Sara Raza",
    phone: "+923001234567",
    email: "",
    student_name: "Ali Raza",
    student_dob: "2019-04-01",
    class_id: uuid(),
    stage: "contacted",
    lost_reason: "",
    assigned_to: null,
    lead_score: null,
    score_factors: null,
    last_contact_at: null,
    next_follow_up_at: "2099-01-10T09:00:00Z",
    follow_up_reminded_at: null,
    is_follow_up_due: false,
    notes: "",
    created_at: "2026-12-01T09:00:00Z",
    updated_at: "2026-12-01T09:00:00Z",
    ...overrides,
  };
}

export function buildCampaign(overrides: Partial<Campaign> = {}): Campaign {
  return {
    id: uuid(),
    name: "Admissions 2027",
    campus_id: null,
    status: "open",
    start_date: "2020-01-01",
    end_date: "2099-12-31",
    target_class_ids: [],
    form_schema: { fields: [] },
    ...overrides,
  };
}

/** A draft as a staff entry makes it. */
function buildApplication(overrides: Partial<Application>): Application {
  return {
    id: uuid(),
    application_no: "APP-2027-00001",
    admission_campaign_id: uuid(),
    lead_id: null,
    applicant_name: "Ali Raza",
    applicant_dob: "2019-04-01",
    applicant_gender: "",
    guardian_name: "Sara Raza",
    guardian_phone: "+923001234567",
    guardian_email: "",
    class_id: uuid(),
    campus_id: null,
    form_data: {},
    status: "draft",
    submitted_via: "dashboard",
    submitted_at: null,
    reviewed_by: null,
    review_notes: "",
    created_at: "2026-12-11T09:00:00Z",
    updated_at: "2026-12-11T09:00:00Z",
    ...overrides,
  };
}

/** The actions a draft and a submitted application list (`applications/actions.py`). */
const APPLICATION_ACTIONS: Record<string, string[]> = {
  draft: ["edit", "submit", "withdraw", "reissue_token"],
  submitted: ["edit", "review", "withdraw", "reissue_token"],
};

/** What the stubs received, for a spec to assert the request bodies on. */
export interface FunnelRequests {
  enquiryCreates: unknown[];
  leadUpdates: unknown[];
  leadConverts: unknown[];
  applicationCreates: unknown[];
  applicationUpdates: unknown[];
}

export function emptyFunnelRequests(): FunnelRequests {
  return {
    enquiryCreates: [],
    leadUpdates: [],
    leadConverts: [],
    applicationCreates: [],
    applicationUpdates: [],
  };
}

export interface AdmissionsFunnelOptions {
  enquiries?: Enquiry[];
  leads?: Lead[];
  campaigns?: Campaign[];
  /** The id a new enquiry's create flags in `meta.duplicate_of`; none when unset. */
  duplicateOf?: string;
  /** The id of the draft application `:convert`, or a staff entry, creates. */
  applicationId?: string;
  /** The job id `POST /leads:import` answers with; `jobsModule` serves its polls. */
  importJobId?: string;
  received?: FunnelRequests;
}

/**
 * The admissions funnel's endpoints (module doc §16): enquiries with their quick capture and
 * duplicate flag, leads with a stage update, `:convert` and `:import`, and the open campaigns
 * the convert dialog lists, and an application entered, edited and submitted by staff. Lists honour `ordering`; a lost stage without a reason is the API's
 * 400 on `lost_reason`.
 */
export function admissionsFunnelModule(options: AdmissionsFunnelOptions = {}): MockModule {
  const enquiries = [...(options.enquiries ?? [])];
  const leads = [...(options.leads ?? [])];
  const campaigns = [...(options.campaigns ?? [buildCampaign()])];
  const received = options.received ?? emptyFunnelRequests();
  const applicationId = options.applicationId ?? uuid();
  const applications: Application[] = [];

  const missingAnswers = (application: Application) =>
    (
      campaigns.find((item) => item.id === application.admission_campaign_id)?.form_schema.fields ??
      []
    )
      .filter((field) => field.required && application.form_data[field.key] === undefined)
      .map((field) => `form_data.${field.key}`);
  const detail = (application: Application) => ({
    ...application,
    allowed_actions: APPLICATION_ACTIONS[application.status] ?? [],
    missing: missingAnswers(application),
    submit_requires_override: false,
  });

  return (api) => {
    api.get("/enquiries", (request) =>
      pagedList(ordered(enquiries, request.searchParams.get("ordering") ?? "-created_at")),
    );
    api.get("/enquiries/:enquiryId", (request) => {
      const enquiry = enquiries.find((item) => item.id === request.params["enquiryId"]);
      return enquiry ? ok(enquiry) : fail(404, "Not found.");
    });
    api.post("/enquiries", (request) => {
      const body = (request.json() as Partial<Enquiry> | null) ?? {};
      received.enquiryCreates.push(body);
      const created = buildEnquiry({ ...body, phone: "+923001234567" });
      enquiries.unshift(created);
      return options.duplicateOf
        ? ok(created, { status: 201, meta: { duplicate_of: options.duplicateOf } })
        : ok(created, { status: 201 });
    });

    api.get("/leads", (request) =>
      pagedList(ordered(leads, request.searchParams.get("ordering") ?? "next_follow_up_at")),
    );
    // `:leadsAction` captures the collection's colon action itself (":import").
    api.post("/leads:leadsAction", (request) => {
      if (request.params["leadsAction"] !== ":import" || !options.importJobId) {
        return fail(404, "Not found.");
      }
      return ok({ job_id: options.importJobId }, { status: 202 });
    });
    api.patch("/leads/:leadId", (request) => {
      const lead = leads.find((item) => item.id === request.params["leadId"]);
      if (!lead) return fail(404, "Not found.");
      const body = (request.json() as Partial<Lead> | null) ?? {};
      if (body.stage === "lost" && !body.lost_reason) {
        return fail(400, "Invalid input.", {
          details: [{ field: "lost_reason", issue: "A lost lead needs a reason." }],
        });
      }
      received.leadUpdates.push(body);
      Object.assign(lead, body);
      return ok(lead);
    });
    // `POST /leads/{id}:convert`: the id and the action arrive as one segment.
    api.post("/leads/:leadAction", (request) => {
      const [leadId, action] = (request.params["leadAction"] ?? "").split(":");
      const lead = leads.find((item) => item.id === leadId);
      if (action !== "convert" || !lead) return fail(404, "Not found.");
      const body = (request.json() as Record<string, string> | null) ?? {};
      received.leadConverts.push(body);
      const application = buildApplication({
        id: applicationId,
        admission_campaign_id: body["admission_campaign_id"],
        lead_id: lead.id,
        applicant_name: lead.student_name,
        class_id: lead.class_id ?? body["class_id"],
        campus_id: body["campus_id"] ?? null,
      });
      applications.push(application);
      return ok(application, { status: 201 });
    });

    // The application page `:convert` opens: its record, its campaign and its (empty) children.
    api.get("/applications/:applicationId", (request) => {
      const application = applications.find((item) => item.id === request.params["applicationId"]);
      return application ? ok(detail(application)) : fail(404, "Not found.");
    });
    api.get("/applications", () => pagedList(applications));
    api.post("/applications", (request) => {
      const body = (request.json() as Partial<Application> | null) ?? {};
      received.applicationCreates.push(body);
      const application = buildApplication({ ...body, id: applicationId });
      applications.push(application);
      return ok(application, { status: 201 });
    });
    api.patch("/applications/:applicationId", (request) => {
      const application = applications.find((item) => item.id === request.params["applicationId"]);
      if (!application) return fail(404, "Not found.");
      const body = (request.json() as Partial<Application> | null) ?? {};
      received.applicationUpdates.push(body);
      Object.assign(application, body, { updated_at: "2026-12-11T10:00:00Z" });
      return ok(application);
    });
    // `POST /applications/{id}:submit`: a required answer still missing is the API's 422.
    api.post("/applications/:applicationAction", (request) => {
      const [id, action] = (request.params["applicationAction"] ?? "").split(":");
      const application = applications.find((item) => item.id === id);
      if (action !== "submit" || !application) return fail(404, "Not found.");
      if (missingAnswers(application).length > 0) {
        return fail(422, "The application is incomplete.");
      }
      application.status = "submitted";
      return ok(application);
    });
    api.get("/admission-campaigns/:campaignId", (request) => {
      const campaign = campaigns.find((item) => item.id === request.params["campaignId"]);
      return campaign ? ok(campaign) : fail(404, "Not found.");
    });
    api.get("/application-documents", () => pagedList([]));
    api.get("/interviews", () => pagedList([]));
    api.get("/admission-decisions", () => pagedList([]));

    api.get("/admission-campaigns", (request) => {
      const status = request.searchParams.get("status");
      return pagedList(campaigns.filter((item) => !status || item.status === status));
    });
  };
}
