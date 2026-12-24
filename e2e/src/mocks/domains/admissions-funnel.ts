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
    ...overrides,
  };
}

/** What the stubs received, for a spec to assert the request bodies on. */
export interface FunnelRequests {
  enquiryCreates: unknown[];
  leadUpdates: unknown[];
  leadConverts: unknown[];
}

export function emptyFunnelRequests(): FunnelRequests {
  return { enquiryCreates: [], leadUpdates: [], leadConverts: [] };
}

export interface AdmissionsFunnelOptions {
  enquiries?: Enquiry[];
  leads?: Lead[];
  campaigns?: Campaign[];
  /** The id a new enquiry's create flags in `meta.duplicate_of`; none when unset. */
  duplicateOf?: string;
  /** The draft application id `:convert` answers with. */
  applicationId?: string;
  /** The job id `POST /leads:import` answers with; `jobsModule` serves its polls. */
  importJobId?: string;
  received?: FunnelRequests;
}

/**
 * The admissions funnel's endpoints (module doc §16): enquiries with their quick capture and
 * duplicate flag, leads with a stage update, `:convert` and `:import`, and the open campaigns
 * the convert dialog lists. Lists honour `ordering`; a lost stage without a reason is the API's
 * 400 on `lost_reason`.
 */
export function admissionsFunnelModule(options: AdmissionsFunnelOptions = {}): MockModule {
  const enquiries = [...(options.enquiries ?? [])];
  const leads = [...(options.leads ?? [])];
  const campaigns = [...(options.campaigns ?? [buildCampaign()])];
  const received = options.received ?? emptyFunnelRequests();
  const applicationId = options.applicationId ?? uuid();
  const applications: Record<string, unknown>[] = [];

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
      const application = {
        id: applicationId,
        application_no: "APP-2027-00001",
        admission_campaign_id: body["admission_campaign_id"] ?? null,
        lead_id: lead.id,
        applicant_name: lead.student_name,
        class_id: lead.class_id,
        campus_id: body["campus_id"] ?? null,
        status: "draft",
        submitted_via: "dashboard",
        created_at: "2026-12-11T09:00:00Z",
        updated_at: "2026-12-11T09:00:00Z",
      };
      applications.push(application);
      return ok(application, { status: 201 });
    });

    // The application page `:convert` opens: its record, its campaign and its (empty) children.
    api.get("/applications/:applicationId", (request) => {
      const application = applications.find(
        (item) => item["id"] === request.params["applicationId"],
      );
      // The detail's server-computed fields: a fresh draft may be submitted or withdrawn.
      return application
        ? ok({
            ...application,
            allowed_actions: ["submit", "withdraw", "reissue_token"],
            missing: [],
            submit_requires_override: false,
          })
        : fail(404, "Not found.");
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
