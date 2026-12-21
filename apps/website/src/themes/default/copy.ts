/**
 * The renderer's visible strings, English only (website-cms plan, Deferred: renderer i18n).
 * One map, so a later i18n pass has a single source to translate.
 */
export const COPY = {
  form: {
    /** Neutral: a person who reaches the honeypot anyway is told to skip it, not what it is. */
    honeypotLabel: "Leave this field empty",
  },
  unavailable: {
    title: "This website is unavailable",
    body: "The site is temporarily offline. Please contact the school directly.",
    metadataTitle: "Not available",
  },
  preview: {
    label: "Preview",
    body: "You are viewing unpublished content.",
    exit: "Exit preview",
  },
  navigation: {
    primary: "Primary",
  },
  footer: {
    socialLinks: "Social media",
    primaryLinks: "Footer",
    secondaryLinks: "Footer secondary",
  },
  faq: {
    heading: "Frequently asked questions",
  },
  events: {
    allDay: "All day",
  },
  gallery: {
    watchVideo: "Watch video",
    itemCount: (shown: number, total: number) => `Showing ${shown} of ${total} items`,
  },
  captcha: {
    loadFailed: "The security check could not load. Please refresh the page.",
    label: "Security check",
  },
  admissions: {
    errors: {
      required: "This field is required.",
      tooLong: (max: number) => `At most ${max} characters.`,
      invalidDate: "Enter a date.",
      invalidNumber: "Enter a number.",
      invalidChoice: "Pick one of the listed options.",
      invalidEmail: "Enter a valid email address.",
      answersTooLarge: "Your answers are too long. Please shorten them.",
      generic: "We could not send this. Please try again in a moment.",
      campaignsFailed: "We could not load the admissions form. Please refresh the page.",
    },
    platformCard: {
      body: "Applications and tracking are handled on our admissions site.",
      apply: "Go to the application form",
      track: "Track an application",
      enquiryBody: "Admission enquiries are handled on our admissions site.",
      enquire: "Go to admissions",
    },
    enquiry: {
      name: "Your name",
      phone: "Phone",
      email: "Email (optional)",
      childName: "Child's name (optional)",
      message: "Message (optional)",
      submit: "Send enquiry",
      sending: "Sending",
      sent: "Thank you — the school has received your enquiry and will be in touch.",
    },
    apply: {
      noCampaigns: "Admissions are not open online at the moment.",
      loading: "Loading the application form",
      campaign: "Admission campaign",
      chooseCampaign: "Choose a campaign",
      applicantSection: "Applicant",
      guardianSection: "Parent or guardian",
      moreSection: "More about the applicant",
      applicantName: "Applicant's full name",
      applicantDob: "Date of birth",
      applicantGender: "Gender (optional)",
      genderBlank: "Prefer not to say",
      gender: { male: "Male", female: "Female", other: "Other", unspecified: "Unspecified" },
      className: "Class applying for",
      chooseClass: "Choose a class",
      guardianName: "Parent or guardian's name",
      guardianPhone: "Phone",
      guardianEmail: "Email (optional)",
      guardianEmailHint:
        "Without an email we cannot send you updates. If you apply with a phone number only, ask the school office for your tracking link.",
      yes: "Yes",
      saveDraft: "Save draft",
      savingDraft: "Saving",
      draftSaved: "Draft saved. You can come back to it in this browser tab.",
      submit: "Submit application",
      submitting: "Submitting",
      captchaNeeded: "Complete the security check above to continue.",
      submittedHeading: "Application submitted",
      submittedNumber: (applicationNo: string) => `Your application number is ${applicationNo}.`,
      trackingIntro: "This is your private tracking link. It is shown only once:",
      bookmark: "Bookmark this page, or copy the link and keep it somewhere safe.",
      phoneOnly:
        "If you gave no email address, the school cannot send you this link again. Ask the school office for it if you lose it.",
      openTracking: "Open my tracking page",
      copyLink: "Copy link",
      linkCopied: "Link copied",
      track: "Already applied? Track your application",
    },
  },
} as const;
