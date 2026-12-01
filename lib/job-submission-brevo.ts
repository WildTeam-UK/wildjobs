import "server-only";
import { createTrustedClient } from "./supabase/trusted";
import { submissionConsentText } from "./job-submission-copy";
import type { JobUrlSubmission } from "./job-submission-database.types";

export function submissionBrevoConfigured() {
  return (
    !!process.env.BREVO_API_KEY?.trim() && /^[1-9]\d*$/.test(process.env.BREVO_SUBMISSIONS_LIST_ID || "")
  );
}

async function brevo(path: string, init: RequestInit = {}) {
  const response = await fetch(`https://api.brevo.com/v3${path}`, {
    ...init,
    headers: {
      "api-key": process.env.BREVO_API_KEY!,
      "Content-Type": "application/json",
      accept: "application/json",
    },
    signal: AbortSignal.timeout(10000),
    cache: "no-store",
  });
  return response;
}

export async function syncSubmissionContact(
  submission: Pick<JobUrlSubmission, "email" | "consent_at" | "consent_version">,
) {
  if (!submissionBrevoConfigured() || !submission.email)
    throw new Error("Brevo subscription configuration is incomplete.");
  const path = `/contacts/${encodeURIComponent(submission.email)}`;
  const current = await brevo(path);
  if (current.ok) {
    const contact = (await current.json()) as {
      emailBlacklisted?: boolean;
      listUnsubscribed?: number[];
      listIds?: number[];
    };
    const listId = Number(process.env.BREVO_SUBMISSIONS_LIST_ID);
    if (contact.emailBlacklisted || contact.listUnsubscribed?.includes(listId)) return "suppressed" as const;
    // A retry must not overwrite the original recorded subscription consent.
    if (contact.listIds?.includes(listId)) return "synced" as const;
  } else if (current.status !== 404) throw new Error(`Brevo contact check failed (${current.status}).`);
  const attributes = {
    WILDJOBS_CONSENT_AT: submission.consent_at,
    WILDJOBS_CONSENT_VERSION: submission.consent_version,
    WILDJOBS_CONSENT_TEXT: submissionConsentText,
    WILDJOBS_CONSENT_SOURCE: "https://jobs.wildteam.org.uk/for-employers",
  };
  const response = await brevo(current.ok ? path : "/contacts", {
    method: current.ok ? "PUT" : "POST",
    body: JSON.stringify({
      ...(current.ok ? {} : { email: submission.email }),
      listIds: [Number(process.env.BREVO_SUBMISSIONS_LIST_ID)],
      attributes,
    }),
  });
  // Never write EMAIL or emailBlacklisted: existing unsubscribes remain authoritative.
  if (!response.ok) throw new Error(`Brevo subscription update failed (${response.status}).`);
  return "synced" as const;
}

export async function syncNextSubmissionSubscription() {
  if (!submissionBrevoConfigured()) return { subscriptions: 0, configured: false };
  const db = createTrustedClient();
  const claim = await db.rpc("claim_job_submission_subscription");
  if (claim.error) throw new Error("Subscription queue could not be loaded.");
  if (!claim.data) return { subscriptions: 0, configured: true };
  const submission = claim.data as unknown as JobUrlSubmission;
  let status: "pending" | "synced" | "suppressed" = "pending";
  let issue: string | undefined;
  try {
    status = await syncSubmissionContact(submission);
  } catch (error) {
    issue = error instanceof Error ? error.message : "Brevo subscription update failed.";
  }
  const saved = await db.rpc("finish_job_submission_subscription", {
    p_id: submission.id,
    p_attempt: submission.brevo_attempts,
    p_status: status,
    ...(issue ? { p_error: issue } : {}),
  });
  if (saved.error) throw new Error("Subscription result could not be recorded.");
  return { subscriptions: status === "pending" ? 0 : 1, configured: true };
}
