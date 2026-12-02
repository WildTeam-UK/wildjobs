import { pageMetadata } from "@/lib/page-metadata";
import { SubmissionForm } from "./submission-form";
import styles from "./page.module.css";

export const metadata = pageMetadata({
  title: "Share conservation opportunities for free",
  description:
    "Share conservation jobs, consulting opportunities, volunteering and internships for free. Submit a public advert, recruitment page or jobs feed to WildJobs.",
  path: "/for-employers",
});

export default async function ForEmployers({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  return (
    <main>
      <section className={styles.hero}>
        <div className={`shell ${styles.heroInner}`}>
          <p className="eyebrow">Free conservation recruitment · Worldwide</p>
          <h1>Great conservation careers should be open to everyone</h1>
          <p className={styles.intro}>
            Conservation needs talented people everywhere. Finding the right opportunity, or reaching the
            right candidates, shouldn’t depend on the ability to pay.
          </p>
          <a className={`action ${styles.heroAction}`} href="#submit">
            Share an opportunity <span aria-hidden="true">↗</span>
          </a>
        </div>
      </section>
      <section className={`shell ${styles.content}`}>
        <div className={styles.explanation}>
          <p className="eyebrow">More opportunities. Fewer barriers.</p>
          <h2>Help conservation talent find its next opportunity</h2>
          <p>
            WildJobs is WildTeam’s free conservation jobs board, connecting applicants and recruiters around
            the world. We want everyone to have access to great opportunities and candidates, without the
            barrier of cost.
          </p>
          <p>
            Help us bring more opportunities to more people by sharing a publicly available job advert,
            recruitment page or jobs feed. We welcome jobs, consulting opportunities, volunteer roles and
            internships that help protect and restore nature.
          </p>
          <ol className={styles.steps}>
            <li>
              <strong>Share a public link</strong>
              <span>No need to rewrite an advert. A single job, careers page or feed is welcome.</span>
            </li>
            <li>
              <strong>We check it and connect it</strong>
              <span>
                We aim to have eligible jobs live within 72 hours. If there’s an issue, we’ll contact you.
              </span>
            </li>
            <li>
              <strong>Reach more conservationists</strong>
              <span>
                Applicants follow the listing to the original advert to apply. Connected recruitment pages and
                feeds can keep supplying new roles.
              </span>
            </li>
          </ol>
          <p className={styles.note}>
            Recruitment pages with no current vacancies can still be connected. We only accept links to public
            adverts and recruitment sources; adverts cannot be written or hosted on WildJobs.
          </p>
        </div>
        <div id="submit" className={styles.panel}>
          <p className="eyebrow">Make a connection</p>
          <h2>Share your link</h2>
          <p>A few details are all we need to get started.</p>
          {params.submitted === "1" ? (
            <div role="status" className={styles.success}>
              <h3>Thank you for sharing</h3>
              <p>
                We’ve received your link. We aim to have eligible jobs live within 72 hours. If there’s an
                issue, we’ll contact you.
              </p>
              <a href="/for-employers#submit">Share another link</a>
            </div>
          ) : (
            <>
              {params.submissionError ? (
                <p role="alert">
                  We couldn’t accept that submission. Check your details and try again, or return shortly if
                  you’ve already sent several links.
                </p>
              ) : null}
              <SubmissionForm />
            </>
          )}
        </div>
      </section>
    </main>
  );
}
