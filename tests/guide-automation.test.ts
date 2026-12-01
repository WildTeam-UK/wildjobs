import { afterEach, beforeEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  rpc: vi.fn(),
  workspace: vi.fn(),
  publish: vi.fn(),
  expand: vi.fn(),
  backlog: vi.fn(),
  research: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("../lib/supabase/trusted", () => ({ createTrustedClient: () => ({ rpc: mocks.rpc }) }));
vi.mock("../lib/guide-workflow", () => ({
  guideWorkspace: mocks.workspace,
  autoPublishEligibleGuides: mocks.publish,
}));
vi.mock("../lib/guide-expansion", () => ({
  expandCareerGuides: mocks.expand,
  researchCareerGuide: mocks.research,
}));
vi.mock("../lib/guide-discovery-backlog", () => ({ maintainGuideDiscovery: mocks.backlog }));
import { runGuideAutomation } from "../lib/guide-automation";
import { POST } from "../app/api/automation/guides/route";
beforeEach(() => {
  vi.resetAllMocks();
  mocks.rpc.mockImplementation(async (name: string) => ({
    data: name === "claim_directory_guide_refresh" ? { lease: "lease", discover: true } : true,
    error: null,
  }));
  mocks.workspace.mockResolvedValue({ schemaReady: true, fixture: "one fresh snapshot" });
  mocks.publish.mockResolvedValue({ published: 0, deferred: [] });
  mocks.expand.mockResolvedValue({ status: "no_eligible_family" });
  mocks.backlog.mockResolvedValue({ status: "up_to_date", unassessed: 0 });
});
it("does no workspace, advert or research reads when the durable input fingerprint is unchanged", async () => {
  mocks.rpc.mockResolvedValue({ data: null, error: null });
  expect(await runGuideAutomation()).toEqual({ status: "unchanged" });
  expect(mocks.workspace).not.toHaveBeenCalled();
  expect(mocks.publish).not.toHaveBeenCalled();
  expect(mocks.expand).not.toHaveBeenCalled();
  expect(mocks.backlog).not.toHaveBeenCalled();
  expect(mocks.rpc).toHaveBeenCalledTimes(1);
});
it("uses a single fresh snapshot and completes the durable lease after publication and resumable backlog processing", async () => {
  await runGuideAutomation();
  expect(mocks.workspace).toHaveBeenCalledExactlyOnceWith(true);
  expect(mocks.publish).toHaveBeenCalledWith(await mocks.workspace.mock.results[0].value);
  expect(mocks.backlog).toHaveBeenCalledWith(await mocks.workspace.mock.results[0].value);
  expect(mocks.rpc).toHaveBeenLastCalledWith(
    "finish_directory_guide_refresh",
    expect.objectContaining({ p_success: true, p_lease: "lease" }),
  );
});
it("does not run research again during an evidence-triggered check on the same day", async () => {
  mocks.rpc.mockImplementation(async (name: string) => ({
    data: name === "claim_directory_guide_refresh" ? { lease: "lease", discover: false } : true,
    error: null,
  }));
  await runGuideAutomation();
  expect(mocks.expand).not.toHaveBeenCalled();
  expect(mocks.backlog).not.toHaveBeenCalled();
});
it("releases failures without consuming the pending evidence fingerprint", async () => {
  mocks.publish.mockRejectedValue(new Error("Temporary publication failure"));
  await expect(runGuideAutomation()).rejects.toThrow("Temporary publication failure");
  expect(mocks.rpc).toHaveBeenLastCalledWith(
    "finish_directory_guide_refresh",
    expect.objectContaining({ p_success: false }),
  );
});
it("records a failed inventory step visibly and keeps it scheduled instead of declaring discovery complete", async () => {
  mocks.backlog.mockRejectedValue(new Error("Every proposed occupation must receive taxonomy review"));
  expect(await runGuideAutomation()).toMatchObject({
    backlog: {
      status: "research_deferred",
      taxonomy_pending: true,
      reason: "Every proposed occupation must receive taxonomy review",
    },
  });
});
it("rejects unauthorised HTTP requests before any database read", async () => {
  expect(
    (await POST(new Request("https://example.invalid/api/automation/guides", { method: "POST" }))).status,
  ).toBe(401);
  expect(mocks.rpc).not.toHaveBeenCalled();
});
it("publishes only the specifically requested reviewed correction without claiming or running discovery", async () => {
  vi.stubEnv("AUTOMATION_SECRET", "a-secure-test-automation-secret");
  const selected = { slug: "programme-manager", kind: "career", version: 3 };
  mocks.workspace.mockResolvedValue({
    schemaReady: true,
    catalogue: [selected, { slug: "crew-leader", kind: "career", version: 3 }],
  });
  mocks.publish.mockResolvedValue({ published: 1, deferred: [] });
  const response = await POST(
    new Request("https://example.invalid/api/automation/guides", {
      method: "POST",
      headers: {
        Authorization: "Bearer a-secure-test-automation-secret",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ mode: "publish-reviewed", slug: "programme-manager" }),
    }),
  );
  expect(await response.json()).toMatchObject({
    status: "published",
    slug: "programme-manager",
    published: 1,
  });
  expect(mocks.publish).toHaveBeenCalledWith(expect.objectContaining({ catalogue: [selected] }));
  expect(mocks.rpc).not.toHaveBeenCalled();
  expect(mocks.backlog).not.toHaveBeenCalled();
  expect(mocks.research).not.toHaveBeenCalled();
});
it("cannot publish an unrequested occupation or an uncorrected edition through targeted publication", async () => {
  vi.stubEnv("AUTOMATION_SECRET", "a-secure-test-automation-secret");
  const request = (slug: string) =>
    new Request("https://example.invalid/api/automation/guides", {
      method: "POST",
      headers: {
        Authorization: "Bearer a-secure-test-automation-secret",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ mode: "publish-reviewed", slug }),
    });
  expect((await POST(request("ecologist"))).status).toBe(400);
  expect(mocks.workspace).not.toHaveBeenCalled();
  mocks.workspace.mockResolvedValue({ catalogue: [{ slug: "crew-leader", kind: "career", version: 2 }] });
  expect((await POST(request("crew-leader"))).status).toBe(400);
  expect(mocks.publish).not.toHaveBeenCalled();
});

afterEach(() => vi.unstubAllEnvs());
it("exercises the same research engine in authenticated preview mode without publishing or claiming maintenance", async () => {
  vi.stubEnv("AUTOMATION_SECRET", "a-secure-test-automation-secret");
  mocks.workspace.mockResolvedValue({
    catalogue: [
      {
        slug: "ecologist",
        kind: "career",
        accent: "Ecologist",
        sources: [{ url: "https://nationalcareers.service.gov.uk/job-profiles/ecologist" }],
      },
    ],
  });
  mocks.research.mockResolvedValue({ status: "ready", content: { slug: "ecologist" } });
  const result = await POST(
    new Request("https://example.invalid/api/automation/guides", {
      method: "POST",
      headers: {
        Authorization: "Bearer a-secure-test-automation-secret",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ mode: "preview", slug: "ecologist" }),
    }),
  );
  expect(result.status).toBe(200);
  expect(result.headers.get("cache-control")).toBe("no-store");
  expect(mocks.research).toHaveBeenCalledWith(
    { slug: "ecologist", label: "Ecologist", titles: ["Ecologist"] },
    {
      sourceUrls: ["https://nationalcareers.service.gov.uk/job-profiles/ecologist"],
      includeRejectedContent: true,
    },
  );
  expect(mocks.publish).not.toHaveBeenCalled();
  expect(mocks.expand).not.toHaveBeenCalled();
  expect(mocks.backlog).not.toHaveBeenCalled();
  expect(mocks.rpc).not.toHaveBeenCalled();
});
it("can verify known research without a Data API call or publication when the database is unavailable", async () => {
  vi.stubEnv("AUTOMATION_SECRET", "a-secure-test-automation-secret");
  mocks.research.mockResolvedValue({ status: "ready" });
  const response = await POST(
    new Request("https://example.invalid/api/automation/guides", {
      method: "POST",
      headers: { Authorization: "Bearer a-secure-test-automation-secret" },
      body: JSON.stringify({ mode: "preview-research", slug: "crew-leader" }),
    }),
  );
  expect(response.status).toBe(200);
  expect(mocks.workspace).not.toHaveBeenCalled();
  expect(mocks.rpc).not.toHaveBeenCalled();
  expect(mocks.publish).not.toHaveBeenCalled();
});
it("does not allow preview research for an unknown occupation", async () => {
  vi.stubEnv("AUTOMATION_SECRET", "a-secure-test-automation-secret");
  mocks.workspace.mockResolvedValue({ catalogue: [] });
  const result = await POST(
    new Request("https://example.invalid/api/automation/guides", {
      method: "POST",
      headers: { Authorization: "Bearer a-secure-test-automation-secret" },
      body: JSON.stringify({ mode: "preview", slug: "invented-career" }),
    }),
  );
  expect(result.status).toBe(400);
  expect(mocks.research).not.toHaveBeenCalled();
  expect(mocks.publish).not.toHaveBeenCalled();
});

it("uses actual matching occupation titles for live generation verification", async () => {
  vi.stubEnv("AUTOMATION_SECRET", "a-secure-test-automation-secret");
  mocks.workspace.mockResolvedValue({
    catalogue: [
      { slug: "ecologist", kind: "career", matchSlug: "ecologist", accent: "Ecologist", sources: [] },
    ],
    jobs: [
      { title: "Senior Ecologist", feed_text: "" },
      { title: "Project Manager", feed_text: "" },
    ],
    aliases: [],
  });
  mocks.research.mockResolvedValue({ status: "ready" });
  await POST(
    new Request("https://example.invalid/api/automation/guides", {
      method: "POST",
      headers: { Authorization: "Bearer a-secure-test-automation-secret" },
      body: JSON.stringify({ mode: "preview", slug: "ecologist" }),
    }),
  );
  expect(mocks.research).toHaveBeenCalledWith(
    { slug: "ecologist", label: "Ecologist", titles: ["Senior Ecologist"] },
    expect.anything(),
  );
});

it("replays a discovered occupation with only real matching jobs and no database claim or publication", async () => {
  vi.stubEnv("AUTOMATION_SECRET", "a-secure-test-automation-secret");
  mocks.workspace.mockResolvedValue({
    catalogue: [
      { slug: "ranger", kind: "career", matchSlug: "ranger" },
      { slug: "ecologist", kind: "career", matchSlug: "ecologist" },
    ],
    jobs: [
      { id: 1, title: "Ranger", feed_text: "" },
      { id: 2, title: "Ecologist", feed_text: "" },
    ],
    aliases: [{ normalized_title: "ranger", role_slug: "ranger" }],
    revisions: [],
  });
  mocks.expand.mockResolvedValue({ status: "verified_preview" });
  const response = await POST(
    new Request("https://example.invalid/api/automation/guides", {
      method: "POST",
      headers: { Authorization: "Bearer a-secure-test-automation-secret" },
      body: JSON.stringify({ mode: "replay-expansion", slug: "ranger" }),
    }),
  );
  expect(response.status).toBe(200);
  expect(mocks.expand).toHaveBeenCalledWith(
    expect.objectContaining({
      catalogue: [expect.objectContaining({ slug: "ecologist" })],
      jobs: [expect.objectContaining({ id: 1 })],
      aliases: [],
    }),
    { dryRun: true },
  );
  expect(mocks.publish).not.toHaveBeenCalled();
  expect(mocks.rpc).not.toHaveBeenCalled();
});
