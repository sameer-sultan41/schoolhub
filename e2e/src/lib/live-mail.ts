import { env } from "@/env";

/**
 * Reads the emails the live stack sent, from Mailpit's API (compose's test mailbox). An
 * invitation's token exists only in its email, so this is the only honest way for a spec to
 * accept one. Nothing here ever puts a link in an error message.
 */

/** Sending is a Celery task: queued on commit, retried by the worker. */
const MAIL_TIMEOUT_MS = 30_000;
const MAIL_POLL_MS = 500;

const INVITATION_LINK = /https?:\/\/[^\s"<>]+\/accept-invite#[^\s"<>]+/;

interface MailSummary {
  ID: string;
  To: { Address: string }[];
}

async function mailpit<T>(path: string): Promise<T> {
  const response = await fetch(`${env.MAILPIT_URL}/api/v1${path}`);
  if (!response.ok) throw new Error(`Mailpit ${path} answered ${String(response.status)}`);
  return (await response.json()) as T;
}

/** Newest first. Mailpit's `to:` matches part of an address, so the address is compared again. */
async function messagesTo(email: string): Promise<MailSummary[]> {
  const query = new URLSearchParams({ query: `to:"${email}"` });
  const { messages } = await mailpit<{ messages: MailSummary[] }>(`/search?${query.toString()}`);
  return messages.filter((message) =>
    message.To.some(({ Address }) => Address.toLowerCase() === email.toLowerCase()),
  );
}

/** The newest invitation link sent to `email`; a resend kills the older ones. */
export async function invitationLink(email: string): Promise<string> {
  const deadline = Date.now() + MAIL_TIMEOUT_MS;
  while (Date.now() < deadline) {
    for (const { ID } of await messagesTo(email)) {
      const { Text } = await mailpit<{ Text: string }>(`/message/${ID}`);
      const link = INVITATION_LINK.exec(Text)?.[0];
      if (link) return link;
    }
    await new Promise((resolve) => setTimeout(resolve, MAIL_POLL_MS));
  }
  throw new Error(`no invitation email reached ${email} within ${String(MAIL_TIMEOUT_MS)} ms`);
}
