import type { Theme } from "@/themes/types";
import { Footer } from "./chrome/footer";
import { Navigation } from "./chrome/navigation";
import { AboutSchool } from "./sections/about-school";
import { AdmissionsCta } from "./sections/admissions-cta";
import { ApplicationForm } from "./sections/application-form";
import { ClassesList } from "./sections/classes-list";
import { ContactForm } from "./sections/contact-form";
import { DepartmentsGrid } from "./sections/departments-grid";
import { EventsList } from "./sections/events-list";
import { Faq } from "./sections/faq";
import { Gallery } from "./sections/gallery";
import { Hero } from "./sections/hero";
import { NewsList } from "./sections/news-list";
import { NoticeBoard } from "./sections/notice-board";
import { PrincipalMessage } from "./sections/principal-message";
import { RichText } from "./sections/rich-text";
import { TeachersGrid } from "./sections/teachers-grid";

/**
 * Theme v1 — the default theme (website-builder.md §2).
 *
 * `section.type → component`, keyed by the generated `SectionTypeEnum`, so a type the API adds
 * fails `tsc` here until it is registered. `null` would render nothing, so a declared type can
 * ship its component later; every v1 type is rendered.
 */
export const defaultTheme: Theme = {
  name: "default",
  label: "SchoolHub Default",
  sections: {
    hero: Hero,
    about_school: AboutSchool,
    principal_message: PrincipalMessage,
    departments_grid: DepartmentsGrid,
    teachers_grid: TeachersGrid,
    classes_list: ClassesList,
    admissions_cta: AdmissionsCta,
    application_form: ApplicationForm,
    events_list: EventsList,
    news_list: NewsList,
    notice_board: NoticeBoard,
    gallery: Gallery,
    contact_form: ContactForm,
    rich_text: RichText,
    faq: Faq,
  },
  Navigation,
  Footer,
};

export { themeStyle, THEME_TOKENS } from "./tokens";
