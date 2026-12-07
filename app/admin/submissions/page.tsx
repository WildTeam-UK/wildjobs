import Link from "next/link";
import { requireAdministrator } from "@/lib/auth/staff";
import { createTrustedClient } from "@/lib/supabase/trusted";
import { pageMetadata } from "@/lib/page-metadata";
import { submissionBrevoConfigured } from "@/lib/job-submission-brevo";
import { SubmitButton } from "@/components/submit-button";
import { reviewSubmission, processNextSubmission } from "./actions";
import type { SourcePreview } from "@/lib/source-config";

export const metadata = pageMetadata({
  title: "URL submissions",
  description: "Review public job and recruitment source submissions.",
  staff: true,
});
const labels = {
  received: "Awaiting check",
  checking: "Checking source",
  ready: "Source handoff needs attention",
  needs_review: "Needs attention",
  approved: "Accepted into job pipeline",
  declined: "Not accepted",
};
export default async function Submissions({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requireAdministrator();
  const db = createTrustedClient();
  const params = await searchParams;
  const show = params.show === "resolved" ? "resolved" : "pending";
  const page = Math.max(1, Math.min(10000, Math.floor(Number(params.page)) || 1));
  let query = db.from("job_url_submissions").select("*", { count: "exact" }).order("created_at");
  query =
    show === "resolved"
      ? query.in("status", ["approved", "declined"])
      : query.not("status", "in", "(approved,declined)");
  const result = await query.range((page - 1) * 30, page * 30 - 1);
  if (result.error) throw new Error("Submissions could not be loaded.");
  const sourceIds = result.data.map((s) => s.source_id).filter((id): id is number => id !== null);
  const sources = sourceIds.length
    ? await db.from("directory_sources").select("*").in("id", sourceIds)
    : { data: [], error: null };
  if (sources.error) throw new Error("Submission sources could not be loaded.");
  const when = (date: string) => new Date(date).toLocaleString("en-GB", { timeZone: "Europe/London" });
  return (
    <main className="staff-page directory-admin">
      <header className="staff-hero shell">
        <div>
          <p className="eyebrow">Community contributions</p>
          <h1>URL submissions</h1>
        </div>
        <p>
          Readable public adverts, recruitment pages and feeds enter the job pipeline automatically. Review
          links here when access, parsing or a source change needs attention.
        </p>
      </header>
      <section className="staff-section shell">
        {typeof params.message === "string" ? <p role="status">{params.message}</p> : null}
        {typeof params.error === "string" ? <p role="alert">{params.error}</p> : null}
        {!submissionBrevoConfigured() ? (
          <p role="status">
            Brevo syncing is not configured yet. Opt-in choices are saved privately and will sync after
            BREVO_API_KEY and BREVO_SUBMISSIONS_LIST_ID are configured.
          </p>
        ) : null}
        <p>
          <Link href="/admin/submissions">Awaiting review</Link> ·{" "}
          <Link href="/admin/submissions?show=resolved">Reviewed submissions</Link> ·{" "}
          <Link href="/admin/sources">Manage sources</Link>
        </p>
        <form action={processNextSubmission}>
          <SubmitButton idleLabel="Check next submission" pendingLabel="Checking…" />
        </form>
        <p>
          We aim to publish eligible jobs within 72 hours. Contact submitters directly if a link needs
          clarification. Source approval does not guarantee a job is live: check the import status below.
        </p>
        {!result.data.length ? (
          <p>No {show === "resolved" ? "reviewed submissions" : "submissions awaiting review"}.</p>
        ) : null}
        <div className="directory-source-list">
          {result.data.map((submission) => {
            const source = sources.data?.find((s) => s.id === submission.source_id);
            const preview = source?.check_result as unknown as SourcePreview | null;
            const hours = Math.floor((Date.now() - new Date(submission.created_at).getTime()) / 3600000);
            const overdue = !["approved", "declined"].includes(submission.status) && hours >= 72;
            return (
              <article className="directory-source-card" key={submission.id}>
                <h2>{submission.organisation}</h2>
                <p>
                  <a
                    href={submission.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    style={{ overflowWrap: "anywhere" }}
                  >
                    {submission.url}
                  </a>
                </p>
                <p>
                  <strong>{labels[submission.status]}</strong> · Submitted {when(submission.created_at)}
                  {overdue ? " · Over 72 hours: follow up" : ` · ${hours} hours ago`}
                </p>
                <p>
                  Contact:{" "}
                  {submission.email ? (
                    <a href={`mailto:${submission.email}`}>{submission.email}</a>
                  ) : (
                    "Contact details removed under the retention policy"
                  )}
                </p>
                {submission.issue ? <p role="status">{submission.issue}</p> : null}
                {source ? (
                  <>
                    <p>
                      Source: {source.name} ·{" "}
                      {source.removed_at ? "Removed" : source.enabled ? "Imports enabled" : "Imports paused"}{" "}
                      · {source.last_seen_count} listings in last import
                      {source.last_feed_at
                        ? ` · Last import ${when(source.last_feed_at)}`
                        : " · Not imported yet"}
                    </p>
                    {source.last_error ? <p>Import needs attention: {source.last_error}</p> : null}
                  </>
                ) : null}
                {preview?.complete || preview?.adaptive?.verified ? (
                  <details>
                    <summary>
                      {preview.complete
                        ? "Source preview"
                        : preview.adaptive?.phase === "watching"
                          ? "Connected, watching for vacancies"
                          : "Discovery in progress"}
                      : {preview.liveCount} verified current jobs · {preview.kind}
                    </summary>
                    {preview.count === 0 ? (
                      <p>
                        {preview.complete
                          ? "No current vacancies. This source can still be connected for future roles."
                          : "Discovery is continuing automatically. Verified adverts can publish while the remaining pages are checked."}
                      </p>
                    ) : (
                      <ul>
                        {preview.jobs.map((job) => (
                          <li key={job.url}>
                            <a href={job.url} target="_blank" rel="noopener noreferrer">
                              {job.title}
                            </a>{" "}
                            · {job.organisation} · {job.location}
                          </li>
                        ))}
                      </ul>
                    )}
                  </details>
                ) : null}
                <p>
                  Email updates:{" "}
                  {submission.subscribe
                    ? `Opted in · ${submission.brevo_status}${submission.brevo_error ? ` · ${submission.brevo_error}` : ""}`
                    : "Not requested"}
                </p>
                {!["approved", "declined"].includes(submission.status) ? (
                  <div className="directory-source-actions">
                    {submission.source_id && ["ready", "needs_review"].includes(submission.status) ? (
                      <form action={reviewSubmission}>
                        <input type="hidden" name="id" value={submission.id} />
                        <input type="hidden" name="action" value="approve" />
                        <label>
                          <input type="checkbox" name="reviewed" required /> I have checked the original
                          advert, organisation, access and reuse conditions.
                        </label>
                        <SubmitButton
                          idleLabel="Approve source and import"
                          pendingLabel="Approving and importing…"
                        />
                      </form>
                    ) : null}
                    <form action={reviewSubmission}>
                      <input type="hidden" name="id" value={submission.id} />
                      <input type="hidden" name="action" value="retry" />
                      <SubmitButton idleLabel="Recheck URL" pendingLabel="Checking…" />
                    </form>
                    <form action={reviewSubmission}>
                      <input type="hidden" name="id" value={submission.id} />
                      <input type="hidden" name="action" value="decline" />
                      <SubmitButton idleLabel="Mark not accepted" pendingLabel="Saving…" />
                    </form>
                  </div>
                ) : null}
              </article>
            );
          })}
        </div>
        <nav aria-label="Submission pages">
          {page > 1 ? (
            <Link href={`/admin/submissions?show=${show}&page=${page - 1}`}>Previous page</Link>
          ) : null}{" "}
          {page * 30 < (result.count || 0) ? (
            <Link href={`/admin/submissions?show=${show}&page=${page + 1}`}>Next page</Link>
          ) : null}
        </nav>
      </section>
    </main>
  );
}
