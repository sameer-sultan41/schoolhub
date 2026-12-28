# Accountant guide

For the person who bills fees and takes payments.

## What you can do

- Bill every student for a month in one go.
- Record a payment at the counter, in full or in part.
- Give the parent a receipt.

## Before you start

- Find the invitation email from your school. Its link works for a few days, and the page shows the last date.
- The owner must have set up the school's fees and made them active.

## Steps

### 1. Create your account

{{shot:accountant-01-accept-invitation}}

1. Open the link in your invitation email.
2. Type a password in **{{auth.password.new}}**, and again in **{{auth.password.confirm}}**. Use at least 10 characters.
3. Click **{{auth.acceptInvite.submit}}**.
4. Sign in with your email address and the new password.

**You should see:** the SchoolHub dashboard.

To use SchoolHub in Urdu, click **{{nav.locale.ur}}** above the sign-in form. After you sign in, click your picture at the top of the page, then **{{nav.locale.label}}**.

### 2. Bill the month

{{shot:accountant-02-generate-invoices}}

1. In the menu on the side, open **Fees & Finance**, then **Invoices**.
2. Click **{{fees.invoices.actions.generate}}**.
3. Under **{{fees.invoices.generate.structure}}**, choose the fee.
4. Under **{{fees.invoices.generate.month}}**, choose the month.
5. Click **{{fees.invoices.generate.submit}}** and wait for it to finish.

**You should see:** how many invoices were created. Click **{{fees.invoices.generate.done}}**.

A student who was already billed for that month is skipped, so nobody is billed twice.

### 3. Check the invoices

{{shot:accountant-03-invoices}}

1. Look at the list. Each student has an invoice number, a due date and a balance.
2. To see who still owes money, turn on **{{fees.invoices.filters.defaulters}}**.

**You should see:** one invoice for each student.

### 4. Take a payment

{{shot:accountant-04-record-payment}}

1. In the menu, open **Fees & Finance**, then **Counter**.
2. Search for the student and choose their name.
3. Beside the invoice, click **{{fees.counter.invoices.record}}**.
4. Type the amount you received. It can be less than the full amount.
5. Choose how it was paid. A cheque or bank transfer also needs its reference number. Then click **{{fees.counter.dialog.submit}}**.

**You should see:** a green message with the amount and the receipt number.

### 5. Give the receipt

{{shot:accountant-05-receipt}}

1. Click **{{fees.counter.receipt.print_pdf}}**. The receipt is saved to your computer as a file.
2. Open the file and print it, or send it to the parent.
3. Click **{{fees.counter.receipt.done}}**.

**You should see:** the invoice with its new, lower balance. An invoice that is paid in full leaves this list. The parent can also download this receipt in the parent portal.

## Common problems

- **There is no fee to choose when billing.** The fee structure is not active. Ask the owner to activate it.
- **The print button did not open the printer.** It saves a file. Look in your computer's Downloads folder.
- **A student was skipped.** They were already billed for that month.

## Who to contact

Ask the owner or the person who runs SchoolHub at your school.
