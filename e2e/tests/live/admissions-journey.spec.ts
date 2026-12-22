import { randomUUID } from "node:crypto";
import {
  buildLiveCampus,
  buildLiveClass,
  buildLiveGuardian,
  buildLiveSection,
} from "@/data/live-factories";
import { env } from "@/env";
import { expect, test } from "@/fixtures";
import { day, postToStore, publicCall, type UploadSlot } from "@/lib/live-admissions";
import { createLiveSession } from "@/lib/live-api";
import { todaysSession } from "@/lib/live-attendance-register";
import {
  E2E_PRINCIPAL_EMAIL,
  E2E_SCHOOL_ADMIN_EMAIL,
  E2E_TEACHER_LOGIN_EMPLOYEE_NUMBER,
} from "@/lib/seed-constants";

/**
 * Live lane — requires the real stack, seeded (`seed_e2e_data`; see
 * `tests/live/tenant-isolation.spec.ts`'s header for the run command).
 *
 * admissions.md end to end: a published campaign, a public application with the fake CAPTCHA,
 * a birth certificate posted to the stack's S3-compatible store and confirmed, the staff
 * review, the document verified, an interview held and scored, an accept drafted by the admin
 * and approved by the principal (a drafter may not approve its own decision), the offer
 * confirmed with the applicant's token, then the enrollment with a new guardian. What only the
 * real stack proves: each step's state rule holds against the next service, the enrollment
 * writes a student with a guardian, an emergency contact, an enrollment in the section and a
 * copy of the verified document, and the dashboard's students directory lists that student.
 *
 * Auth budget (`AuthEndpointThrottle`, e2e/AGENTS.md): the worker's admin session, one login
 * as the principal, and one browser login at the end. Nothing refreshes.
 *
 * The interviewer is the seeded teacher login, the one seeded staff row with an active portal
 * account. The interview starts five seconds out, because a result can be recorded only once
 * it has started. A completed interview stays booked, so the slot starts after that teacher's
 * latest booking ends: a retry, or a run soon after another, waits for it (up to
 * `MAX_INTERVIEW_WAIT_MS`, then fails) instead of getting a 400 on `scheduled_at` for the overlap.
 */
test.use({ storageState: { cookies: [], origins: [] } });

interface Identified {
  id: string;
}

interface Booking {
  scheduled_at: string;
  duration_minutes: number;
  status: string;
}

/** Statuses that hold the interviewer's time (interviews/services.py `BOOKED_STATUSES`). */
const BOOKED_STATUSES = new Set(["scheduled", "completed", "no_show"]);

const INTERVIEW_LEAD_MS = 5_000;
const RESULT_WAIT_MS = 30_000;
const MAX_INTERVIEW_WAIT_MS = 10 * 60_000;

test.describe("admissions journey (real API, public applicant to enrolled student)", () => {
  test("an application moves from the website to an enrolled student with a guardian", async ({
    page,
    loginPage,
    dashboardPage,
    studentsPage,
    liveApiClient: admin,
  }) => {
    test.slow();
    const tag = randomUUID().slice(0, 8);
    const lastName = `Applicant ${tag}`;

    // --- 1. A campus, a class and a section, and a campaign for them. ---
    // The campaign must be open today and start within its session: use the seeded current one.
    const campus = (await admin.post("/campuses", buildLiveCampus())).data as Identified;
    const session = await todaysSession(admin);
    const schoolClass = (await admin.post("/classes", buildLiveClass())).data as Identified;
    const section = (
      await admin.post("/sections", {
        ...buildLiveSection(),
        class_id: schoolClass.id,
        campus_id: campus.id,
      })
    ).data as Identified;
    const campaign = (
      await admin.post("/admission-campaigns", {
        name: `E2E journey ${tag}`,
        academic_session_id: session.id,
        campus_id: campus.id,
        target_class_ids: [schoolClass.id],
        start_date: day(-2),
        end_date: day(30),
        required_documents: ["birth_certificate"],
      })
    ).data as Identified;
    await admin.post(`/admission-campaigns/${campaign.id}:publish`);

    // --- 2. The public application, its birth certificate, then the submit. ---
    const applied = await publicCall("applications", {
      captchaAction: "admissions-apply",
      body: {
        campaign_id: campaign.id,
        class_id: schoolClass.id,
        applicant_name: `E2E ${lastName}`,
        applicant_dob: "2020-05-01",
        guardian_name: "E2E Guardian",
        guardian_phone: "+92 300 1112233",
        form_data: {},
        submit: false,
      },
    });
    expect(applied.status).toBe(201);
    const token = ((await applied.json()) as { data: { token: string } }).data.token;

    const bytes = new TextEncoder().encode(`%PDF-1.4 e2e journey ${tag}\n`);
    const presigned = await publicCall("application/documents", {
      token,
      body: {
        document_type: "birth_certificate",
        original_name: "birth.pdf",
        mime_type: "application/pdf",
        size_bytes: bytes.length,
      },
    });
    expect(presigned.status).toBe(201);
    const slot = ((await presigned.json()) as { data: UploadSlot }).data;
    expect((await postToStore(slot, bytes, "application/pdf")).ok).toBe(true);
    const confirmPath = `application/documents/${slot.upload_id}:confirm`;
    expect((await publicCall(confirmPath, { token, body: {} })).status).toBe(200);

    const submitted = await publicCall("application:submit", {
      token,
      captchaAction: "admissions-submit",
      body: {},
    });
    expect(submitted.status).toBe(200);

    // --- 3. Staff review it and verify the document. ---
    const listed = await admin.get<Identified[]>("/applications", {
      query: { campaign: campaign.id },
    });
    expect(listed.data).toHaveLength(1);
    const [application] = listed.data;
    if (!application) throw new Error("expected the public application in the campaign's list");
    await admin.post(`/applications/${application.id}:review`, { review_notes: "Complete." });
    const documents = await admin.get<Identified[]>("/application-documents", {
      query: { application: application.id },
    });
    expect(documents.data).toHaveLength(1);
    const [document] = documents.data;
    if (!document) throw new Error("expected the confirmed birth certificate");
    await admin.post(`/application-documents/${document.id}:verify`, {});

    // --- 4. An interview with the seeded teacher, scored once it has started. ---
    const staff = await admin.get<Array<Identified & { employee_number: string }>>("/staff", {
      query: { search: E2E_TEACHER_LOGIN_EMPLOYEE_NUMBER },
    });
    const interviewer = staff.data.find(
      (row) => row.employee_number === E2E_TEACHER_LOGIN_EMPLOYEE_NUMBER,
    );
    if (!interviewer) throw new Error("expected the seeded teacher login's staff row");
    const bookings = await admin.get<Booking[]>("/interviews", {
      query: { interviewer: interviewer.id, ordering: "-scheduled_at" },
    });
    const bookedUntil = Math.max(
      0,
      ...bookings.data
        .filter((booking) => BOOKED_STATUSES.has(booking.status))
        .map((booking) => Date.parse(booking.scheduled_at) + booking.duration_minutes * 60_000),
    );
    const startsAt = Math.max(Date.now() + INTERVIEW_LEAD_MS, bookedUntil + 1_000);
    const untilStart = startsAt - Date.now();
    if (untilStart > MAX_INTERVIEW_WAIT_MS) {
      throw new Error(
        `The interviewer is booked until ${new Date(bookedUntil).toISOString()}, more than ` +
          "10 minutes away. Cancel or clear that booking, or reseed the stack.",
      );
    }
    test.setTimeout(test.info().timeout + untilStart);
    const interview = (
      await admin.post("/interviews", {
        application_id: application.id,
        interviewer_id: interviewer.id,
        scheduled_at: new Date(startsAt).toISOString(),
        duration_minutes: 5,
        mode: "in_person",
      })
    ).data as Identified;
    await expect(async () => {
      await admin.post(`/interviews/${interview.id}:record-result`, {
        status: "completed",
        score: "8.50",
        recommendation: "recommend",
        remarks: "Ready for the class.",
      });
    }).toPass({ timeout: untilStart + RESULT_WAIT_MS });

    // --- 5. The admin drafts the accept; the principal approves it. ---
    const offerExpiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
    const decision = (
      await admin.post("/admission-decisions", {
        application_id: application.id,
        decision: "accepted",
        reason: "Interview passed.",
        offer_expires_at: offerExpiresAt,
      })
    ).data as Identified;
    const principal = await createLiveSession({
      identifier: E2E_PRINCIPAL_EMAIL,
      password: env.LIVE_ADMIN_PASSWORD,
    });
    const approved = await principal.post<{ status: string }>(
      `/admission-decisions/${decision.id}:approve`,
      {},
    );
    expect(approved.data.status).toBe("approved");

    // --- 6. The applicant confirms the offer with the token. ---
    expect((await publicCall("application:confirm-offer", { token, body: {} })).status).toBe(200);

    // --- 7. Enroll, creating a new guardian. ---
    const guardian = buildLiveGuardian();
    const enrolled = await admin.post<{ enrolled_student_id: string }>(
      `/admission-decisions/${decision.id}:enroll`,
      {
        first_name: "E2E",
        last_name: lastName,
        gender: "female",
        section_id: section.id,
        admission_date: session.enrollmentDate,
        relationship: "mother",
        new_guardian: guardian,
      },
    );
    const studentId = enrolled.data.enrolled_student_id;
    expect(studentId).toBeTruthy();

    // --- 8. The student, with each record the enrollment writes. ---
    const student = await admin.get<{ campus_id: string; status: string }>(
      `/students/${studentId}`,
    );
    expect(student.data).toMatchObject({ campus_id: campus.id, status: "active" });
    const links = await admin.get<Array<{ relationship: string; is_primary: boolean }>>(
      `/students/${studentId}/guardians`,
    );
    expect(links.data).toEqual([
      expect.objectContaining({ relationship: "mother", is_primary: true }),
    ]);
    const contacts = await admin.get<Array<{ phone: string }>>(
      `/students/${studentId}/emergency-contacts`,
    );
    expect(contacts.data).toEqual([expect.objectContaining({ phone: guardian.phone })]);
    const inSection = await admin.get<Identified[]>("/students", {
      query: { section_id: section.id, academic_session_id: session.id },
    });
    expect(inSection.data.map((row) => row.id)).toEqual([studentId]);
    const copies = await admin.get<Array<{ document_type: string }>>(
      `/students/${studentId}/documents`,
    );
    expect(copies.data).toEqual([expect.objectContaining({ document_type: "birth_certificate" })]);

    // --- 9. The dashboard's students directory lists the new student. ---
    await loginPage.goto();
    await loginPage.signIn({
      identifier: E2E_SCHOOL_ADMIN_EMAIL,
      password: env.LIVE_ADMIN_PASSWORD,
    });
    await expect(page).toHaveURL("/dashboard");
    await expect(dashboardPage.heading).toBeVisible();
    await dashboardPage.navLink("Students").click();
    await studentsPage.searchInput.fill(lastName);
    await expect(studentsPage.row(lastName)).toBeVisible();
  });
});
