import { pageMetadata } from "@/lib/page-metadata";
import Link from "next/link";
import { requireStaff } from "@/lib/auth/staff";
import { guideWorkspace, guideSourcesCurrent } from "@/lib/guide-workflow";
import { buildGuideMarket } from "@/lib/guide-market";
import { matchCareerRole, normalizeRoleTitle } from "@/lib/career-role-matching";
import { guidePath } from "@/lib/guide-content";
import { guideName } from "@/lib/guide-seo";
import { collectGuideEvidence, refreshGuide, reviewRole } from "./actions";
import { SubmitButton } from "@/components/submit-button";
import { getGuideDiscoveryBacklog, guideDiscoveryTitles } from "@/lib/guide-discovery-backlog";
export const maxDuration = 150;
export const metadata = pageMetadata({
  title: "Manage career guides",
  description: "Review and manage WildJobs conservation sector and career guides.",
  path: "/admin/guides",
  staff: true,
});

export default async function GuideAdmin({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  await requireStaff();
  const [workspace, params, discovery] = await Promise.all([
    guideWorkspace(),
    searchParams,
    getGuideDiscoveryBacklog(),
  ]);
  const discoveryTitles = guideDiscoveryTitles(workspace);
  const unassessed = discoveryTitles.filter(
    (t) => !discovery.assessments.some((a) => a.normalized_title === t.key),
  ).length;
  const guideCatalog = workspace.catalogue;
  const roleLabels = Object.fromEntries(
    guideCatalog.filter((g) => g.kind === "career").map((g) => [g.slug, guideName(g)]),
  );
  const candidates = workspace.jobs
    .map((job) => ({ job, match: matchCareerRole(job.title, job.feed_text, workspace.aliases) }))
    .filter(
      ({ job, match }) =>
        match.status !== "unmatched" ||
        workspace.aliases.some((a) => a.normalized_title === normalizeRoleTitle(job.title)),
    );
  return (
    <main className="staff-page directory-admin">
      <header className="staff-hero shell">
        <div>
          <p className="eyebrow">Evidence and editorial review</p>
          <h1>Career guides</h1>
        </div>
        <p>
          Sector and career guides share the directory’s canonical vacancies. Figures update independently of
          published prose. Guides publish automatically after ten detailed matching adverts from at least two
          employers, with current research sources. Separately edited drafts are preserved.
        </p>
      </header>
      <section className="staff-section shell" aria-labelledby="occupation-backlog">
        <h2 id="occupation-backlog">Automatic occupation backlog</h2>
        <p>
          Eligibility uses the entire live and archived collection: 10 distinct detailed canonical adverts
          from at least 2 named employers. Salary and recent-market figures keep their separate twelve-month
          window.
        </p>
        <p>
          {discoveryTitles.length - unassessed} of {discoveryTitles.length} unmatched titles assessed ·{" "}
          {unassessed} awaiting assessment. Existing role matches and staff exclusions are preserved. Each
          scheduled run continues from saved progress; there is no daily publication cap.
        </p>
        {discovery.progress.reason ? (
          <p role="status">Discovery is awaiting retry: {discovery.progress.reason}</p>
        ) : null}
        {discovery.progress.taxonomy_issues?.length ? (
          <p role="status">Occupation grouping checks: {discovery.progress.taxonomy_issues.join("; ")}</p>
        ) : null}
        {discovery.backlog.length ? (
          discovery.backlog
            .filter((entry) => entry.title_keys.length > 0 || entry.status === "published")
            .toSorted((a, b) => b.adverts - a.adverts)
            .map((entry) => (
              <article className="guide-admin-card" key={entry.slug}>
                <h3>{entry.label}</h3>
                <p>
                  {entry.adverts} detailed adverts · {entry.employers} employers ·{" "}
                  {entry.status.replaceAll("_", " ")}
                </p>
                <p>{entry.reason}</p>
                {entry.last_attempt_at ? (
                  <p>
                    Last attempt: {new Date(entry.last_attempt_at).toLocaleString("en-GB")}
                    {entry.status === "deferred"
                      ? ` · Next retry: ${new Date(entry.next_attempt_at).toLocaleString("en-GB")}`
                      : ""}
                  </p>
                ) : null}
                <details>
                  <summary>Assessed job titles ({entry.title_keys.length})</summary>
                  <ul>
                    {entry.title_keys.map((title) => (
                      <li key={title}>{title}</li>
                    ))}
                  </ul>
                </details>
              </article>
            ))
        ) : (
          <p>The first full archive assessment will populate this list.</p>
        )}
        <details>
          <summary>
            Titles held or excluded during assessment (
            {discovery.assessments.filter((a) => a.disposition !== "occupation").length})
          </summary>
          <ul>
            {discovery.assessments
              .filter((a) => a.disposition !== "occupation")
              .map((a) => (
                <li key={a.normalized_title}>
                  {a.normalized_title}: {a.reason}
                </li>
              ))}
          </ul>
        </details>
      </section>
      <section className="staff-section shell">
        {params.error ? <p role="alert">{params.error}</p> : null}
        {params.published ? (
          <p role="status">The reviewed guide is published. The previous version remains in its history.</p>
        ) : null}
        {!workspace.schemaReady ? (
          <p role="status">
            The guide storage migrations need attention. Existing published guides remain available. Apply the
            guide expansion migration before preparing or publishing new evidence drafts.
          </p>
        ) : null}
        {guideCatalog.map((guide) => {
          const market = buildGuideMarket(workspace.jobs, guide, workspace.aliases),
            versions = workspace.revisions.filter((r) => r.guide_slug === guide.slug),
            published = versions.find((r) => r.status === "published");
          return (
            <article className="guide-admin-card" key={guide.slug}>
              <h2>{guideName(guide)}</h2>
              <p>
                {market.history.length} adverts in the last year · {market.evidence.length} detailed records
                across the archive · {market.evidenceEmployers} evidence employers · {market.current.length}{" "}
                open now
              </p>
              <p>
                {guide.kind === "career"
                  ? market.draftEligible
                    ? "Evidence threshold reached: automatic publication is eligible"
                    : "Waiting for 10 detailed, distinct adverts from at least 2 employers"
                  : market.draftEligible
                    ? "Evidence threshold reached: automatic publication is eligible"
                    : "Waiting for 10 detailed, distinct adverts from at least 2 employers"}
                .{" "}
                {guideSourcesCurrent(guide)
                  ? "Research sources are within their 90-day review period."
                  : "Research sources need checking before publication."}
              </p>
              <p>
                {published?.reviewed_at
                  ? `Last editorial review: ${new Date(published.reviewed_at).toLocaleDateString("en-GB")}`
                  : "No published review yet"}{" "}
                · Content version {guide.version}
              </p>
              <p>
                <Link href={guidePath(guide)}>View public page</Link> ·{" "}
                <Link href={`/admin/guides/${guide.slug}`}>Review draft and history</Link>
              </p>
              {workspace.schemaReady ? (
                <form action={refreshGuide}>
                  <input type="hidden" name="slug" value={guide.slug} />
                  <SubmitButton idleLabel="Refresh evidence draft" pendingLabel="Preparing draft…" />
                </form>
              ) : null}
            </article>
          );
        })}
        <h2>Original advert evidence</h2>
        <p>
          The feed importer retains the source text it already reads, without an extra AI run. For existing
          adverts, collect up to ten missing snapshots at a time. Blocked or expired originals retain a
          clearly labelled feed-text fallback.
        </p>
        {workspace.schemaReady ? (
          <form action={collectGuideEvidence}>
            <SubmitButton
              idleLabel="Collect next 10 advert snapshots"
              pendingLabel="Reading original adverts…"
            />
          </form>
        ) : null}
      </section>
      <section className="staff-section shell">
        <h2>Career role matching</h2>
        <p>
          {candidates.filter(({ match }) => match.status === "review").length} titles need review. A confirmed
          mapping applies to future adverts with the same normalised title. It does not change the source
          title or merge different seniority levels.
        </p>
        <div className="guide-role-review">
          {candidates.map(({ job, match }) => (
            <details key={job.id}>
              <summary>
                {match.status === "review"
                  ? "Needs review"
                  : match.status === "matched"
                    ? "Included"
                    : "Excluded"}{" "}
                · {job.title} · {job.organisation_name}
              </summary>
              <p>
                {match.reason} · Level: {match.seniority}
                {match.roleSlug ? ` · Family: ${roleLabels[match.roleSlug]}` : ""}
              </p>
              <p>{job.feed_text.slice(0, 1800)}</p>
              <p>
                <a href={job.source_url} target="_blank" rel="noopener noreferrer">
                  Check original advert
                </a>
              </p>
              {workspace.schemaReady ? (
                <form action={reviewRole}>
                  <input type="hidden" name="job_id" value={job.id} />
                  <label>
                    Occupation family{" "}
                    <select name="role_slug" defaultValue={match.roleSlug ?? ""} required>
                      <option value="" disabled>
                        Choose a career family
                      </option>
                      {Object.keys(roleLabels).map((slug) => (
                        <option key={slug} value={slug}>
                          {roleLabels[slug]}
                        </option>
                      ))}
                    </select>
                  </label>{" "}
                  <button className="action" type="submit" name="decision" value="include">
                    Confirm role family
                  </button>{" "}
                  <button
                    className="action action--outline"
                    type="submit"
                    name="decision"
                    value="exclude"
                    formNoValidate
                  >
                    Exclude this title
                  </button>
                </form>
              ) : null}
            </details>
          ))}
        </div>
      </section>
    </main>
  );
}
