import { beforeEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ read: vi.fn(), client: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("../lib/source-reader", () => ({ readSource: mocks.read }));
vi.mock("../lib/supabase/trusted", () => ({ createTrustedClient: mocks.client }));
import { POST } from "../app/api/automation/source-check/route";
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("AUTOMATION_SECRET", "verification-secret");
});
it("rejects unauthenticated diagnostics before parsing a URL or accessing privileged data", async () => {
  const r = await POST(
    new Request("https://jobs.example.org/api/automation/source-check", {
      method: "POST",
      body: JSON.stringify({ url: "http://127.0.0.1/" }),
    }),
  );
  expect(r.status).toBe(401);
  expect(mocks.client).not.toHaveBeenCalled();
  expect(mocks.read).not.toHaveBeenCalled();
});
it("requires an unambiguous bounded request and never provides a publish mutation", async () => {
  for (const body of [{}, { sourceId: 1, url: "https://trust.example.org/jobs" }]) {
    const r = await POST(
      new Request("https://jobs.example.org/api/automation/source-check", {
        method: "POST",
        headers: { authorization: "Bearer verification-secret" },
        body: JSON.stringify(body),
      }),
    );
    expect(r.status).toBe(422);
  }
  expect(mocks.read).not.toHaveBeenCalled();
  expect(mocks.client).not.toHaveBeenCalled();
});
