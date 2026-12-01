import { beforeEach, expect, it, vi } from "vitest";
import {
  jobSubmissionSchema,
  submissionUrlKey,
  submissionOriginAllowed,
} from "../lib/job-submission-validation";
const mocks = vi.hoisted(() => ({
  rpc: vi.fn(),
  staff: vi.fn(),
  check: vi.fn(),
  sync: vi.fn(),
  fetch: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("../lib/supabase/trusted", () => ({ createTrustedClient: () => ({ rpc: mocks.rpc }) }));
vi.mock("../lib/auth/staff", () => ({ requireAdministrator: mocks.staff }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
vi.mock("../lib/job-submissions", () => ({ checkNextJobSubmission: mocks.check }));
vi.mock("../lib/directory-sync", () => ({ syncDirectory: mocks.sync }));
import { POST } from "../app/api/job-submissions/route";
import { reviewSubmission, processNextSubmission } from "../app/admin/submissions/actions";
import { syncSubmissionContact, syncNextSubmissionSubscription } from "../lib/job-submission-brevo";

beforeEach(() => {
  vi.resetAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.stubEnv("AUTOMATION_SECRET", "test-only-submission-protection-secret");
});
function request(values: Record<string, string>, origin = "https://jobs.example.org") {
  return new Request("https://jobs.example.org/api/job-submissions", {
    method: "POST",
    headers: { origin, accept: "application/json", "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(values),
  });
}
const input = {
  url: "https://nature.example.org/jobs/1",
  organisation: "Nature Trust",
  email: "submitter@example.org",
};
it("checks the browser host when Next uses an internal local URL", () => {
  expect(
    submissionOriginAllowed(
      "http://127.0.0.1:3010",
      "http://localhost:3010/api/job-submissions",
      "127.0.0.1:3010",
    ),
  ).toBe(true);
  expect(
    submissionOriginAllowed(
      "https://attacker.example.org",
      "http://localhost:3010/api/job-submissions",
      "127.0.0.1:3010",
    ),
  ).toBe(false);
});
it("accepts only public URLs and retains recruitment hash routes in duplicate matching", () => {
  for (const url of [
    "http://127.0.0.1/job",
    "https://localhost/jobs",
    "https://user:password@example.org/jobs",
    "file:///etc/passwd",
    "https://10.0.0.1/jobs",
  ])
    expect(jobSubmissionSchema.safeParse({ ...input, url, subscribe: false }).success).toBe(false);
  expect(submissionUrlKey("https://www.nature.example.org/jobs/1?utm_source=email")).toBe(input.url);
  expect(
    jobSubmissionSchema.parse({ ...input, email: "  SUBMITTER@example.org ", subscribe: false }).email,
  ).toBe(input.email);
});
it("rejects cross-origin and invalid submissions before touching private data", async () => {
  expect((await POST(request(input, "https://attacker.example.org"))).status).toBe(403);
  expect((await POST(request({ ...input, email: "invalid" }))).status).toBe(400);
  expect(mocks.rpc).not.toHaveBeenCalled();
});
it("saves intake without any Brevo dependency and stores a hashed rate key", async () => {
  mocks.rpc.mockResolvedValue({ data: 1, error: null });
  expect((await POST(request(input))).status).toBe(200);
  expect(mocks.rpc).toHaveBeenCalledWith(
    "receive_job_url_submission",
    expect.objectContaining({
      p_email: input.email,
      p_subscribe: false,
      p_rate_key: expect.stringMatching(/^[a-f0-9]{64}$/),
    }),
  );
});
it("returns safe retryable failures and handles the honeypot without saving", async () => {
  mocks.rpc.mockResolvedValue({ error: { code: "P0001" } });
  expect((await POST(request(input))).status).toBe(429);
  mocks.rpc.mockResolvedValue({ error: { code: "internal", message: "private database detail" } });
  const response = await POST(request(input));
  expect(response.status).toBe(503);
  expect(await response.text()).not.toContain("private database detail");
  mocks.rpc.mockClear();
  expect((await POST(request({ ...input, website: "spam" }))).status).toBe(200);
  expect(mocks.rpc).not.toHaveBeenCalled();
});
it("keeps every review action administrator-only", async () => {
  mocks.staff.mockRejectedValue(new Error("Administrator required"));
  await expect(reviewSubmission(new FormData())).rejects.toThrow("Administrator required");
  await expect(processNextSubmission()).rejects.toThrow("Administrator required");
  expect(mocks.rpc).not.toHaveBeenCalled();
  expect(mocks.check).not.toHaveBeenCalled();
});
it("leaves opted-in contacts queued while Brevo configuration is deferred", async () => {
  vi.stubEnv("BREVO_API_KEY", "");
  expect(await syncNextSubmissionSubscription()).toEqual({ subscriptions: 0, configured: false });
  expect(mocks.rpc).not.toHaveBeenCalled();
});
it("honours existing global and list unsubscribes without rewriting subscription preferences", async () => {
  vi.stubEnv("BREVO_API_KEY", "test-key");
  vi.stubEnv("BREVO_SUBMISSIONS_LIST_ID", "71");
  vi.stubGlobal("fetch", mocks.fetch);
  for (const contact of [{ emailBlacklisted: true }, { listUnsubscribed: [71] }]) {
    mocks.fetch.mockResolvedValueOnce(Response.json(contact));
    expect(
      await syncSubmissionContact({
        email: input.email,
        consent_at: "2026-12-01T12:00:00Z",
        consent_version: "v1",
      }),
    ).toBe("suppressed");
  }
  expect(mocks.fetch).toHaveBeenCalledTimes(2);
});
it("adds opted-in contacts to only the requested list, with consent evidence and no unblock flag", async () => {
  vi.stubEnv("BREVO_API_KEY", "test-key");
  vi.stubEnv("BREVO_SUBMISSIONS_LIST_ID", "71");
  vi.stubGlobal("fetch", mocks.fetch);
  mocks.fetch
    .mockResolvedValueOnce(new Response(null, { status: 404 }))
    .mockResolvedValueOnce(Response.json({ id: 1 }, { status: 201 }));
  expect(
    await syncSubmissionContact({
      email: input.email,
      consent_at: "2026-12-01T12:00:00Z",
      consent_version: "v1",
    }),
  ).toBe("synced");
  const body = JSON.parse(mocks.fetch.mock.calls[1][1].body);
  expect(body.listIds).toEqual([71]);
  expect(body.attributes.WILDJOBS_CONSENT_TEXT).toContain("WildTeam");
  expect(body).not.toHaveProperty("emailBlacklisted");
});
