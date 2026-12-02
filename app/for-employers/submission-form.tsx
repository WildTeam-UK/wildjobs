"use client";
import { useState, type FormEvent } from "react";
import { submissionConsentText } from "@/lib/job-submission-copy";
import type { SubmissionResult } from "@/lib/job-submission-validation";
import styles from "./page.module.css";

export function SubmissionForm() {
  const [result, setResult] = useState<SubmissionResult>({});
  const [pending, setPending] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const form = new FormData(event.currentTarget);
    setPending(true);
    try {
      const response = await fetch("/api/job-submissions", {
        method: "POST",
        headers: { Accept: "application/json" },
        body: new URLSearchParams([...form].map(([key, value]) => [key, String(value)])),
      });
      setResult((await response.json()) as SubmissionResult);
    } catch {
      setResult({ message: "We couldn’t confirm your submission. Please try again shortly." });
    } finally {
      setPending(false);
    }
  }
  if (result.ok)
    return (
      <div className={styles.success} role="status">
        <h3>Thank you for sharing</h3>
        <p>{result.message}</p>
        <button className="action" type="button" onClick={() => setResult({})}>
          Share another link
        </button>
      </div>
    );
  return (
    <form
      action="/api/job-submissions"
      method="post"
      onSubmit={submit}
      className={styles.form}
      aria-busy={pending}
    >
      {result.message ? (
        <p role="alert" className={styles.error}>
          {result.message}
        </p>
      ) : null}
      <div className={styles.field}>
        <label htmlFor="submission-url">Public opportunity, recruitment page or feed URL</label>
        <p id="url-help">Share a link anyone can open, without signing in. We’ll work out what type it is.</p>
        <input
          id="submission-url"
          name="url"
          type="url"
          required
          maxLength={2048}
          placeholder="https://your-organisation.org/jobs"
          autoComplete="url"
          aria-describedby={`url-help${result.errors?.url ? " url-error" : ""}`}
          aria-invalid={!!result.errors?.url}
        />
        {result.errors?.url ? (
          <span id="url-error" className={styles.error}>
            {result.errors.url}
          </span>
        ) : null}
      </div>
      <div className={styles.field}>
        <label htmlFor="submission-organisation">Organisation name</label>
        <input
          id="submission-organisation"
          name="organisation"
          required
          minLength={2}
          maxLength={160}
          autoComplete="organization"
          aria-invalid={!!result.errors?.organisation}
          aria-describedby={result.errors?.organisation ? "organisation-error" : undefined}
        />
        {result.errors?.organisation ? (
          <span id="organisation-error" className={styles.error}>
            {result.errors.organisation}
          </span>
        ) : null}
      </div>
      <div className={styles.field}>
        <label htmlFor="submission-email">Contact email</label>
        <p id="email-help">We’ll use this to contact you if there’s an issue with your submission.</p>
        <input
          id="submission-email"
          name="email"
          type="email"
          required
          maxLength={254}
          autoComplete="email"
          aria-describedby={`email-help${result.errors?.email ? " email-error" : ""}`}
          aria-invalid={!!result.errors?.email}
        />
        {result.errors?.email ? (
          <span id="email-error" className={styles.error}>
            {result.errors.email}
          </span>
        ) : null}
      </div>
      <div className={styles.trap} aria-hidden="true">
        <label htmlFor="submission-website">Leave this field empty</label>
        <input id="submission-website" name="website" tabIndex={-1} autoComplete="off" />
      </div>
      <label className={styles.checkbox}>
        <input type="checkbox" name="subscribe" />
        <span>
          {submissionConsentText}
          <small>Optional. Unsubscribe at any time.</small>
        </span>
      </label>
      <p className={styles.privacy}>
        Your contact email stays private. We keep submission contact details for up to 90 days after review.
        If you opt in, Brevo manages your email subscription.{" "}
        <a href="https://training.wildteam.org.uk/privacy">Read our privacy policy</a>.
      </p>
      <button className="action" type="submit" disabled={pending}>
        {pending ? "Submitting…" : "Share your opportunity"}
      </button>
      <p className={styles.free}>Free to submit. No account needed.</p>
    </form>
  );
}
