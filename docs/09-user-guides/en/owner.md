# Owner and administrator guide

For the person who sets up the school in SchoolHub.

## What you can do

- Set up your school: campus, school year, classes, subjects and fees.
- Add your staff and give each person the right access.
- Bring in your students and their parents from one spreadsheet.
- Invite parents to the parent portal.

## Before you start

- Find the invitation email from SchoolHub. Its link works for a few days, and the page shows the last date.
- Use a computer. The setup screens are easier on a wide screen.
- Have ready: the dates of your school year, your classes and sections, your monthly fee, and an email address for each member of staff.
- Have a spreadsheet of your students, with a parent or guardian for each one.

## Steps

### 1. Create your account

{{shot:owner-01-accept-invitation}}

1. Open the link in your invitation email.
2. Type a password in **{{auth.password.new}}**, and again in **{{auth.password.confirm}}**. Use at least 10 characters.
3. Click **{{auth.acceptInvite.submit}}**.
4. Sign in with your email address and the new password.

**You should see:** your school's dashboard.

To use SchoolHub in Urdu, click **{{nav.locale.ur}}** above the sign-in form. After you sign in, click your picture at the top of the page, then **{{nav.locale.label}}**.

### 2. Open the setup steps

{{shot:owner-02-home}}

1. On the dashboard, find the box **{{onboarding.card.title}}**.
2. Click **{{onboarding.card.continue}}**.

**You should see:** the list of setup steps. A finished step has a green tick. You can stop at any time and come back later.

### 3. Check your school's details

{{shot:owner-03-profile}}

1. Check the school name, timezone, language and currency. You can add your logo here too.
2. If you changed something, click **{{common.save}}**.
3. Click **{{onboarding.actions.confirmProfile}}**, then **{{onboarding.actions.next}}**.

**You should see:** a tick beside **{{onboarding.steps.profile.title}}**.

Check the currency carefully. It can't be changed after the school has recorded an amount.

### 4. Add your campus

{{shot:owner-04-campus}}

1. Click **{{school.campuses.actions.create}}**.
2. Type a name and a short code, such as MAIN. You will need this code for your student spreadsheet.
3. Click **{{common.save}}**, then **{{onboarding.actions.next}}**.

**You should see:** your campus in the list.

### 5. Add the school year

{{shot:owner-05-session}}

1. Click **{{school.sessions.actions.create}}**.
2. Type a name, such as 2026-27, and the first and last day.
3. Click **{{common.save}}**.

**You should see:** the school year in the list.

### 6. Add its terms

{{shot:owner-06-term}}

1. Click the small arrow beside the school year to open its terms.
2. Click **{{school.terms.actions.create}}**. Type a name and dates, then click **{{common.save}}**.
3. Add more terms until they cover the whole school year, from its first day to its last.
4. Click **{{onboarding.actions.next}}**.

**You should see:** a tick beside **{{onboarding.steps.academic_session.title}}**.

### 7. Add classes and sections

{{shot:owner-07-classes}}

1. Click **{{school.classes.actions.create}}**. Type the class name and its level number, then click **{{common.save}}**.
2. Click the small arrow beside the class, then **{{school.sections.actions.create}}**.
3. Type the section name, choose the campus, and click **{{common.save}}**.
4. Do the same for every class, then click **{{onboarding.actions.next}}**.

**You should see:** each class, with its sections under it.

### 8. Add subjects

{{shot:owner-08-subject}}

1. Click **{{school.subjects.actions.create}}**.
2. Type a name and a short code, then click **{{common.save}}**.

**You should see:** the subject in the list.

### 9. Add the kinds of fee you charge

{{shot:owner-09-fee-head}}

1. In the setup list, click **{{onboarding.steps.fee_heads.title}}**, then **{{onboarding.actions.openFeeHeads}}**.
2. Click **{{fees.heads.actions.create}}**.
3. Type a code and a name, such as Tuition fee. Under **{{fees.heads.form.account}}**, choose where the money is counted, such as 4000 Fee income.
4. Click **{{common.save}}**.

**You should see:** the new fee in the list.

### 10. Set the monthly fee

{{shot:owner-10-fee-schedule}}

1. Go back to the setup list: click **Dashboard** in the menu, then **{{onboarding.card.continue}}**. Click **{{onboarding.steps.fee_structures.title}}**, then **{{onboarding.actions.openFeeStructures}}**.
2. Click **{{fees.structures.actions.create}}**. Type a name, choose the school year, and click **{{common.save}}**.
3. Click **{{fees.structures.schedules.actions.create}}**. Choose the fee, type the amount, choose how often it is charged, and type the day of the month it is due.
4. Click **{{common.save}}**.
5. Click **{{fees.structures.actions.activate}}**, and again in the box that asks you to confirm.

**You should see:** an **{{fees.structures.actions.archive}}** button where **{{fees.structures.actions.activate}}** was. Only an active fee structure can bill students.

### 11. Choose your school days

{{shot:owner-11-working-week}}

This is not in the setup list, but do it now. SchoolHub starts with Monday to Friday. If that is right for your school, skip this step.

1. In the menu on the side, open **School**, then **Calendar**.
2. The highlighted days are the days you are open now. Click only a day you want to change, such as Saturday to open it.
3. Click **{{school.calendar.workingDays.save}}**.

**You should see:** the message "{{school.calendar.workingDays.saved}}". Attendance can be marked only on these days.

### 12. Choose what each class studies

{{shot:owner-12-curriculum}}

1. In the menu, open **Academics**, then **Curriculum**.
2. Choose your school year in the box above the table. The button in the next step stays grey until you do.
3. Click **{{academics.curriculum.actions.create}}**. Choose the class and the subject, and type how many periods a week.
4. Click **{{common.save}}**. Do the same for each class and subject.

**You should see:** each class with its subjects. Exams and teacher allocation use this list.

### 13. Add a member of staff

{{shot:owner-13-add-staff}}

1. In the menu, click **Staff**, then **Add Member**.
2. Fill in every box with a red star. Choose **Teaching** for a teacher.
3. Type their email address. The invitation goes there.
4. Click **Add member**.

**You should see:** the person in the staff list.

### 14. Invite them

{{shot:owner-14-invite-staff}}

1. Click the person in the list, then **{{staff.invite.send}}**.
2. Under **{{staff.roles.fields.role}}**, choose their job.
3. Under **{{staff.roles.fields.scope}}**, choose what they can see. See the table below.
4. Click **{{staff.invite.send}}**.

**You should see:** a message that the invitation was sent.

| Person        | Roles                      | {{staff.roles.fields.scope}}   |
| ------------- | -------------------------- | ------------------------------ |
| Class teacher | Class Teacher, and Teacher | {{staff.roles.scope.assigned}} |
| Exam officer  | Exam Staff                 | {{staff.roles.scope.all}}      |
| Principal     | Principal                  | {{staff.roles.scope.all}}      |
| Accountant    | Accountant                 | {{staff.roles.scope.all}}      |

For a teacher, the screen says that most teachers need the whole school. If you choose **{{staff.roles.scope.all}}**, the teacher can open every class. Choose **{{staff.roles.scope.assigned}}** to limit them to their own.

### 15. Give a second role

{{shot:owner-15-second-role}}

A class teacher needs two roles: **Class Teacher** to mark attendance, and **Teacher** to enter marks.

1. In the same person's details, click **{{staff.roles.add}}**.
2. Choose the second role and what it covers.
3. Click **{{common.save}}**.

**You should see:** both roles under the person's name.

### 16. Choose the class teacher

{{shot:owner-16-class-teacher}}

1. In the menu, open **School**, then **Classes & sections**.
2. Click the small arrow beside the class, then the pencil beside the section.
3. Under **{{school.sections.fields.classTeacher}}**, choose the teacher.
4. Click **{{common.save}}**.

**You should see:** the box close. This teacher can now mark this section's attendance.

### 17. Say who teaches each subject

{{shot:owner-17-allocate-teacher}}

1. In the menu, open **Academics**, then **Teacher allocation**.
2. Choose your school year, then click **{{academics.allocations.actions.create}}**.
3. Choose the class, section, subject and teacher.
4. Click **{{common.save}}**.

**You should see:** the teacher in the list. They can now enter marks for that subject.

### 18. Check your student spreadsheet

{{shot:owner-18-import-check}}

1. In the menu, click **Dashboard**, then **{{onboarding.card.continue}}**.
2. In the setup list, click **{{onboarding.steps.students.title}}**, then **{{onboarding.actions.openStudentImport}}**.
3. Click **{{bulkImport.downloadTemplate}}** to get a spreadsheet with the right columns, and fill it in. Each student has one row, with their class, section and parent.
4. Choose your file and click **{{bulkImport.check}}**.

**You should see:** how many students are ready, and a button such as **Import 3 students**. Nothing is saved yet. If a row has a mistake, correct it in your file and choose the file again.

Add each parent's email address. You can't invite a parent without one.

### 19. Import the students

{{shot:owner-19-imported}}

1. Click the button with the number of students.
2. Wait for it to finish, then close the box.

**You should see:** how many students were imported, and how many parents were added with them.

### 20. Go live

{{shot:owner-20-go-live}}

1. Go back to the setup list, as in step 10, and click **{{onboarding.steps.go_live.title}}**.
2. Click **{{onboarding.goLive.activate name="2026-27"}}**. Your own school year's name is on the button.
3. In the box that opens, click **{{school.sessions.lifecycle.activateConfirm}}**.

**You should see:** the message that your school is set up. Attendance, exams and fees now work.

If your school has more modules, such as timetables or staff leave, the list still shows their steps. Your school is live all the same. Do them later, or click **{{onboarding.actions.skip}}**.

### 21. Invite a parent

{{shot:owner-21-invite-parent}}

1. In the menu, click **Students**, then the student's name.
2. Open the **{{students.tabs.guardians}}** tab.
3. Beside the parent, click **{{students.portal.invite}}**.

**You should see:** a message that the invitation was sent. The parent gets an email with a link.

Invite parents early. SchoolHub tells a parent about absences only after they have been invited.

## Common problems

- **An invitation did not arrive, or its link has expired.** Ask the person to look in their spam folder. Then send it again with **{{staff.invite.resend}}**: for staff it is on their own record, for a parent it is on the student's **{{students.tabs.guardians}}** tab. Only the newest link works.
- **A teacher can't enter marks.** Give them the **Teacher** role too (step 15), and allocate them to the subject (step 17).
- **A teacher sees no register.** Make them the class teacher of the section (step 16).
- **A day can't be marked.** Check that it is one of your school days (step 11).
- **The school year can't be activated.** Its terms must cover every day from the first to the last (step 6).

## Who to contact

Ask your SchoolHub contact, the person who created your school's account. Tell them which step you are on and the exact message on the screen.
