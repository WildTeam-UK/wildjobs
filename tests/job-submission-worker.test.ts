import { beforeEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  rpc: vi.fn(),
  sources: vi.fn(),
  read: vi.fn(),
  update: vi.fn(),
  eq: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("../lib/source-reader", () => ({ readSource: mocks.read }));
vi.mock("../lib/supabase/trusted", () => ({
  createTrustedClient: () => ({
    rpc: mocks.rpc,
    from: (table: string) => {
      if (table === "directory_sources") return { select: () => ({ is: mocks.sources }) };
      let filters = 0;
      const query = {
        eq: (...args: unknown[]): unknown => {
          mocks.eq(...args);
          return ++filters === 3 ? Promise.resolve({ error: null }) : query;
        },
      };
      return {
        update: (value: unknown) => {
          mocks.update(value);
          return query;
        },
      };
    },
  }),
}));
import { checkNextJobSubmission } from "../lib/job-submissions";
const submission = {
  id: 1,
  url: "https://trust.example.org/jobs",
  url_key: "https://trust.example.org/jobs",
  organisation: "Nature Trust",
  lease_token: "check-lease",
};
const preview = {
  complete: true,
  count: 0,
  liveCount: 0,
  kind: "html",
  pages: 1,
  jobs: [],
  checkedAt: new Date().toISOString(),
  url: submission.url,
};
beforeEach(() => {
  vi.resetAllMocks();
  mocks.rpc.mockImplementation(async (name: string) =>
    name === "claim_job_url_submission"
      ? { data: submission, error: null }
      : name === "accept_checked_job_submission"
        ? { data: true, error: null }
        : { data: 2, error: null },
  );
  mocks.sources.mockResolvedValue({ data: [], error: null });
});
it("hands a complete public recruitment page to the existing job pipeline automatically", async () => {
  mocks.read.mockResolvedValue({ preview, items: [] });
  expect(await checkNextJobSubmission()).toEqual({ checked: 1, accepted: 1 });
  expect(mocks.read).toHaveBeenCalledWith(
    expect.objectContaining({ url: submission.url, config: expect.objectContaining({ kind: "auto" }) }),
    { memory: undefined },
  );
  expect(mocks.rpc).toHaveBeenCalledWith(
    "attach_job_url_submission",
    expect.objectContaining({ p_id: 1, p_token: "check-lease", p_preview: preview }),
  );
  expect(mocks.rpc.mock.calls.some(([name]) => name === "change_directory_source")).toBe(false);
  expect(mocks.rpc).toHaveBeenCalledWith("accept_checked_job_submission", {
    p_id: 1,
    p_source_id: 2,
    p_revision: 1,
    p_checked_at: preview.checkedAt,
    p_new_source: true,
  });
});
it("retains a source handoff for attention when its revision or staff pause prevents acceptance", async () => {
  mocks.read.mockResolvedValue({ preview, items: [] });
  mocks.rpc.mockImplementation(async (name: string) =>
    name === "claim_job_url_submission"
      ? { data: submission }
      : name === "accept_checked_job_submission"
        ? { data: false }
        : { data: 2 },
  );
  expect(await checkNextJobSubmission()).toEqual({ checked: 1, held: 1 });
  expect(mocks.eq).toHaveBeenCalledWith("status", "ready");
  expect(mocks.update).toHaveBeenCalledWith(
    expect.objectContaining({ issue: expect.stringContaining("paused") }),
  );
});
it("does not accept a lost attachment lease", async () => {
  mocks.read.mockResolvedValue({ preview, items: [] });
  mocks.rpc.mockImplementation(async (name: string) =>
    name === "claim_job_url_submission" ? { data: submission } : { data: null },
  );
  expect(await checkNextJobSubmission()).toMatchObject({ pending: 1 });
  expect(mocks.rpc.mock.calls.some(([name]) => name === "accept_checked_job_submission")).toBe(false);
});
it("holds unsupported or inaccessible URLs for review against their current lease", async () => {
  mocks.read.mockRejectedValue(new Error("No complete vacancy list could be read."));
  expect(await checkNextJobSubmission()).toEqual({ checked: 1, held: 1 });
  expect(mocks.update).toHaveBeenCalledWith(
    expect.objectContaining({
      status: "needs_review",
      issue: "No complete vacancy list could be read.",
      lease_token: null,
    }),
  );
  expect(mocks.eq).toHaveBeenCalledWith("lease_token", "check-lease");
  expect(mocks.rpc.mock.calls.some(([name]) => name === "attach_job_url_submission")).toBe(false);
});
it("persists an unverified discovery checkpoint before source attachment and resumes it", async () => {
  const memory = { version: 1, verified: false, queue: [{ url: submission.url, render: true }], seenIds: [] };
  mocks.rpc.mockImplementation(async (name: string) =>
    name === "claim_job_url_submission"
      ? { data: { ...submission, check_attempts: 2, check_result: { adaptive: memory } } }
      : { data: 2 },
  );
  mocks.read.mockResolvedValue({
    preview: { ...preview, complete: false, kind: "adaptive", adaptive: memory },
    items: [],
  });
  expect(await checkNextJobSubmission()).toMatchObject({ pending: 1 });
  expect(mocks.read).toHaveBeenCalledWith(expect.anything(), { memory });
  expect(mocks.update).toHaveBeenCalledWith(
    expect.objectContaining({
      status: "received",
      check_result: expect.objectContaining({ adaptive: memory }),
    }),
  );
  expect(mocks.rpc.mock.calls.some(([name]) => name === "attach_job_url_submission")).toBe(false);
});
it("retries a provider outage automatically without turning it into a permanent review gate", async () => {
  mocks.read.mockRejectedValue(new Error("429 You have no credits remaining."));
  expect(await checkNextJobSubmission()).toMatchObject({ pending: 1 });
  expect(mocks.update).toHaveBeenCalledWith(
    expect.objectContaining({ status: "received", next_check_at: expect.any(String) }),
  );
});
it("reuses an existing normalised source and rejects a configuration race", async () => {
  mocks.sources.mockResolvedValue({
    data: [
      {
        id: 8,
        feed_url: "https://www.trust.example.org/jobs?utm_source=feed",
        name: "Nature Trust",
        configuration: { kind: "html" },
        configuration_revision: 3,
      },
    ],
    error: null,
  });
  mocks.read.mockResolvedValue({ preview, items: [] });
  mocks.rpc.mockImplementation(async (name: string) =>
    name === "claim_job_url_submission" ? { data: submission } : { data: false },
  );
  expect(await checkNextJobSubmission()).toMatchObject({ held: 1 });
  expect(mocks.rpc).toHaveBeenCalledWith(
    "record_directory_source_check",
    expect.objectContaining({ p_source_id: 8, p_revision: 3 }),
  );
  expect(mocks.rpc.mock.calls.some(([name]) => name === "attach_job_url_submission")).toBe(false);
});
