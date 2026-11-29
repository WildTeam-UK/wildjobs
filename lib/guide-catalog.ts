import "server-only";
import { guideCatalog, validateGuideContent } from "./guide-content";
import { createPublicClient } from "./supabase/public";
import { createTrustedClient } from "./supabase/trusted";
import { cachePublicData } from "./public-data-cache";
import type { RoleAlias } from "./career-role-matching";
const guideSchemaUnavailable = (error: { code?: string } | null) =>
  error?.code === "PGRST205" || error?.code === "42P01";

async function loadGuideFamilyPage(from: number, trusted: boolean) {
  const db = trusted ? createTrustedClient() : createPublicClient();
  const result = await db
    .from("career_guide_families")
    .select("slug,label,title_keys,content")
    .order("slug")
    .range(from, from + 19);
  if (guideSchemaUnavailable(result.error)) return [];
  if (result.error) throw new Error("The researched career catalogue could not be loaded.");
  return result.data;
}
const getPublicGuideFamilyPage = cachePublicData("researched-guide-families-page", (from: number) =>
  loadGuideFamilyPage(from, false),
);
export async function loadGuideFamilies(trusted = false) {
  const families = [];
  for (let from = 0; ; from += 20) {
    const page = trusted ? await loadGuideFamilyPage(from, true) : await getPublicGuideFamilyPage(from);
    families.push(...page);
    if (page.length < 20) return families;
  }
}
export const getPublicGuideFamilies = () => loadGuideFamilies();
export function catalogueWithFamilies(families: Awaited<ReturnType<typeof loadGuideFamilies>>) {
  return [
    ...guideCatalog,
    ...families
      .filter((f) => !guideCatalog.some((g) => g.slug === f.slug))
      .map((f) => {
        const guide = validateGuideContent(f.content);
        if (guide.kind !== "career" || guide.slug !== f.slug)
          throw new Error("Career catalogue identity mismatch.");
        return guide;
      }),
  ];
}
export function familyRoleAliases(families: Awaited<ReturnType<typeof loadGuideFamilies>>): RoleAlias[] {
  return families.flatMap((family) =>
    family.title_keys.map((normalized_title) => ({
      normalized_title,
      role_slug: family.slug,
      automatic: true,
    })),
  );
}

export async function getGuideCatalog(trusted = false) {
  return catalogueWithFamilies(trusted ? await loadGuideFamilies(true) : await getPublicGuideFamilies());
}
