// Provider outages and interrupted handoffs are retryable operational failures.
// Access denials and failed advert evidence still require review.
export function retryableImportError(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  return /\b429\b|\b50[234]\b|no credits remaining|insufficient.quota|rate.limit|timed?\s*out|timeout|ECONNRESET|fetch failed|handoff was interrupted/i.test(
    message,
  );
}
