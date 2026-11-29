import { beforeEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ rpc: vi.fn(), workspace: vi.fn(), publish: vi.fn(), expand: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("../lib/supabase/trusted", () => ({ createTrustedClient: () => ({ rpc: mocks.rpc }) }));
vi.mock("../lib/guide-workflow", () => ({
  guideWorkspace: mocks.workspace,
  autoPublishEligibleGuides: mocks.publish,
}));
vi.mock("../lib/guide-expansion", () => ({ expandCareerGuides: mocks.expand }));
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
});
it("does no workspace, advert or research reads when the durable input fingerprint is unchanged", async () => {
  mocks.rpc.mockResolvedValue({ data: null, error: null });
  expect(await runGuideAutomation()).toEqual({ status: "unchanged" });
  expect(mocks.workspace).not.toHaveBeenCalled();
  expect(mocks.publish).not.toHaveBeenCalled();
  expect(mocks.expand).not.toHaveBeenCalled();
  expect(mocks.rpc).toHaveBeenCalledTimes(1);
});
it("uses a single fresh snapshot and completes the durable lease after publication and daily discovery", async () => {
  await runGuideAutomation();
  expect(mocks.workspace).toHaveBeenCalledExactlyOnceWith(true);
  expect(mocks.publish).toHaveBeenCalledWith(await mocks.workspace.mock.results[0].value);
  expect(mocks.expand).toHaveBeenCalledWith(await mocks.workspace.mock.results[0].value);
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
});
it("releases failures without consuming the pending evidence fingerprint", async () => {
  mocks.publish.mockRejectedValue(new Error("Temporary publication failure"));
  await expect(runGuideAutomation()).rejects.toThrow("Temporary publication failure");
  expect(mocks.rpc).toHaveBeenLastCalledWith(
    "finish_directory_guide_refresh",
    expect.objectContaining({ p_success: false }),
  );
});
it("rejects unauthorised HTTP requests before any database read", async () => {
  expect(
    (await POST(new Request("https://example.invalid/api/automation/guides", { method: "POST" }))).status,
  ).toBe(401);
  expect(mocks.rpc).not.toHaveBeenCalled();
});
