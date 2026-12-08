import { afterEach, beforeEach, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  entries: new Map<string, unknown>(),
  rows: [] as Record<string, unknown>[],
  reads: 0,
  fail: false,
}));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({
  revalidateTag: () => state.entries.clear(),
  unstable_cache:
    (load: (...args: unknown[]) => Promise<unknown>, keys: string[]) =>
    async (...args: unknown[]) => {
      const key = JSON.stringify([keys, args]);
      if (state.entries.has(key)) return state.entries.get(key);
      const value = await load(...args);
      state.entries.set(key, value);
      return value;
    },
}));
vi.mock("../lib/public-guides", () => ({ getReviewedGuideIndex: async () => [] }));
vi.mock("../lib/public-career-roles", () => ({ getPublicRoleAliases: async () => ({ aliases: [] }) }));
vi.mock("../lib/supabase/public", () => ({
  createPublicClient: () => ({
    from: () => {
      let employer = "",
        since = "",
        from = 0,
        to = 199;
      const q = {
        select: () => q,
        eq: (_column: string, name: string) => {
          employer = name;
          return q;
        },
        is: () => q,
        gte: (_column: string, value: string) => {
          since = value;
          return q;
        },
        order: () => q,
        range: async (start: number, end: number) => {
          state.reads++;
          from = start;
          to = end;
          return {
            error: state.fail ? { code: "57014" } : null,
            data: state.rows
              .filter((row) => row.organisation_name === employer && String(row.posted_at) >= since)
              .slice(from, to + 1),
          };
        },
      };
      return q;
    },
  }),
}));
import { getEmployerProfileMarket } from "../lib/employer-profile-market";
import { invalidatePublicData } from "../lib/public-data-cache";

const advert = (id: number, posted_at = "2026-12-01T12:00:00.000Z", name = "Nature Trust") => ({
  id,
  title: "Ecologist",
  organisation_name: name,
  posted_at,
  first_seen_at: posted_at,
  feed_text: "Ecology and conservation",
  sector_slugs: [],
});
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-08T12:00:00Z"));
  state.entries.clear();
  state.reads = 0;
  state.fail = false;
  state.rows = [advert(1)];
});
afterEach(() => vi.useRealTimers());

it("reuses employer history across visits and refreshes after a public mutation", async () => {
  expect((await getEmployerProfileMarket("Nature Trust", [])).adverts).toBe(1);
  const reads = state.reads;
  for (let i = 0; i < 20; i++) await getEmployerProfileMarket("Nature Trust", []);
  expect(state.reads).toBe(reads);
  state.rows.push(advert(2));
  expect((await getEmployerProfileMarket("Nature Trust", [])).adverts).toBe(1);
  invalidatePublicData();
  expect((await getEmployerProfileMarket("Nature Trust", [])).adverts).toBe(2);
});

it("keeps employer cache keys separate and reads every bounded page", async () => {
  state.rows = [...Array.from({ length: 401 }, (_, i) => advert(i)), advert(999, undefined, "Other Trust")];
  expect((await getEmployerProfileMarket("Nature Trust", [])).adverts).toBe(401);
  expect(state.reads).toBe(3);
  expect((await getEmployerProfileMarket("Other Trust", [])).adverts).toBe(1);
});

it("checks the exact rolling window and future adverts on every visit within a cached day", async () => {
  state.rows = [advert(1, "2025-12-08T12:00:30.000Z"), advert(2, "2026-12-08T12:00:30.000Z")];
  expect((await getEmployerProfileMarket("Nature Trust", [])).adverts).toBe(1);
  vi.advanceTimersByTime(60_000);
  const market = await getEmployerProfileMarket("Nature Trust", []);
  expect(market.adverts).toBe(1);
  expect(market.coverageFrom).toBe("2026-12-08T12:00:30.000Z");
  expect(state.reads).toBe(1);
});

it("does not cache a failed history query", async () => {
  state.fail = true;
  await expect(getEmployerProfileMarket("Nature Trust", [])).rejects.toThrow("Employer vacancy history");
  state.fail = false;
  expect((await getEmployerProfileMarket("Nature Trust", [])).adverts).toBe(1);
});
