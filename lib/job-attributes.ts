import catalogue from "./job-attribute-catalogue.json";
import { plainText } from "./directory-text";
import { groundedJobBenefits } from "./job-benefits";
export { jobBenefitLimit } from "./job-benefits";

export const jobAttributeVersion = 1;
export const jobSkillLimit = 10;
export const jobSkills = catalogue.skills;
export const jobBenefits = catalogue.benefits;
type Selection = { slug: string; evidence: string };
const normalise = (value: string) =>
  plainText(value)
    .normalize("NFKC")
    .toLocaleLowerCase("en-GB")
    .replace(/&/g, " and ")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

// Compare word forms without requiring the employer to use our label verbatim.
const words = (value: string) =>
  normalise(value)
    .split(" ")
    .map((word) => {
      if (word.startsWith("communicat")) return "communicat";
      if (/^(?:manage|manages|managed|managing|management)$/.test(word)) return "manage";
      if (/^survey(?:s|ed|ing)?$/.test(word)) return "survey";
      if (word === "gis") return word;
      return word.replace(/ies$/, "y").replace(/(?<=.{3})s$/, "");
    });
function skillMatch(term: (typeof jobSkills)[number], quote: string) {
  const text = words(quote).join(" ");
  return skillAliases.get(term.slug)!.some((alias) => ` ${text} `.includes(` ${alias} `));
}
const skillAliases = new Map(
  jobSkills.map((term) => [
    term.slug,
    [
      ...new Set(
        [...(term.slug === "driving" ? [] : [term.title]), ...term.aliases].map((alias) =>
          words(alias).join(" "),
        ),
      ),
    ],
  ]),
);

// Restrict the automatic recovery pass to duties/requirements. Organisation
// background, training offered to applicants and EEO copy are not job skills.
export function skillEvidenceCandidates(advert: string): Selection[] {
  const text = plainText(advert);
  const start = text.search(
    /\b(?:position summary|about (?:the|this) role|the role|essential (?:functions|duties)|key (?:responsibilities|duties)|responsibilities|qualifications(?: and experience)?|person specification|we(?:'|’)re looking for|we are (?:looking for|seeking)|you will|you(?:'|’)ll)\b/i,
  );
  const role = (start >= 0 ? text.slice(start) : text).split(
    /\b(?:EEO statement|equal opportunit(?:y|ies) (?:statement|employer)|accessibility statement|about (?:us|the organisation|the organization|our organisation|our organization)|what we offer|our benefits|benefits package)\b/i,
  )[0];
  const candidates: Selection[] = [];
  // Keep original wording for private evidence, including list items flattened
  // by the source reader. Window each match instead of discarding long sentences.
  for (const sentence of role
    .split(/[.!?;\n]+/)
    .map((s) => s.trim())
    .filter(Boolean)) {
    if (
      start < 0 &&
      !/\b(?:you|applicants?|candidates?|experience|skills?|ability|require[ds]?|responsib\w*|manage|lead|supervise|conduct|perform|prepare|write|use|recruit|train|deliver|maintain|coordinate|provide|carry out)\b/i.test(
        sentence,
      )
    )
      continue;
    if (
      /\b(?:we offer|we provide|you will receive|you(?:'|’)ll receive|training (?:is |will be )?provided|our mission|our organisation|our organization)\b/i.test(
        sentence,
      )
    )
      continue;
    const tokens = sentence.match(/\S+/g) ?? [];
    const tokenIndexes = tokens.flatMap((token, index) =>
      words(token)
        .filter(Boolean)
        .map(() => index),
    );
    const stemmed = ` ${words(sentence).join(" ")} `;
    for (const term of jobSkills) {
      if (candidates.some((c) => c.slug === term.slug)) continue;
      const position = skillAliases
        .get(term.slug)!
        .filter((alias) => !(term.slug === "administration" && alias === "administrative"))
        .map((alias) => stemmed.indexOf(` ${alias} `))
        .filter((index) => index >= 0)
        .sort((a, b) => a - b)[0];
      if (position === undefined) continue;
      const index = tokenIndexes[stemmed.slice(0, position).trim().split(/\s+/).filter(Boolean).length];
      const begin = Math.max(0, index - 5);
      let end = Math.min(tokens.length, index + 16);
      while (end > index + 1 && tokens.slice(begin, end).join(" ").length > 240) end--;
      const excerpt = tokens.slice(begin, end).join(" ");
      if (
        /\b(?:will help you|learn(?:ing)?|gain (?:experience|skills)|provides training|training (?:is |will be )?provided)\b/i.test(
          excerpt,
        )
      )
        continue;
      if (!skillMatch(term, excerpt) || excluded(tokens.slice(Math.max(0, index - 7), end + 5).join(" ")))
        continue;
      candidates.push({ slug: term.slug, evidence: excerpt });
    }
  }
  return candidates;
}

function excluded(value: string) {
  // 'Not limited to' does not negate a duty. Keep actual exclusions fail-closed.
  const text = normalise(value).replace(/\bnot (?:only|limited to)\b/g, "");
  return /\b(?:no|not|without|unavailable|cannot|can t|don t|doesn t)\b/.test(text);
}

export function groundedJobAttributes(skills: unknown, benefits: unknown, advert: string) {
  const source = normalise(advert);
  const sentences = plainText(advert)
    .split(/[.!?;]+/)
    .map(normalise);
  const collect = (input: unknown, terms: typeof jobSkills, limit: number, skills = false) => {
    const grounded = new Map<string, string>();
    for (const value of Array.isArray(input) ? input : []) {
      if (!value || typeof value !== "object") continue;
      const item = value as Selection;
      const term = terms.find((term) => term.slug === item.slug);
      if (!term || typeof item.evidence !== "string" || item.evidence.length > 240) continue;
      const excerpt = normalise(item.evidence);
      if (excerpt.length < 8 || !source.includes(excerpt)) continue;
      // Conservative omission is preferable to turning a stated exclusion into a filter.
      if (excluded(excerpt)) continue;
      // A cropped quote must not hide negation immediately around the claim.
      const sentence = sentences.find((sentence) => sentence.includes(excerpt));
      const position = (sentence ?? source).indexOf(excerpt);
      const context = (sentence ?? source).slice(Math.max(0, position - 55), position + excerpt.length + 35);
      if (excluded(context)) continue;
      if (
        !(skills
          ? skillMatch(term, excerpt)
          : [term.title, ...term.aliases].some((alias) => ` ${excerpt} `.includes(` ${normalise(alias)} `)))
      )
        continue;
      grounded.set(term.slug, plainText(item.evidence));
      if (grounded.size >= limit) break;
    }
    return grounded;
  };
  const s = collect(skills, jobSkills, jobSkillLimit, true);
  const b = groundedJobBenefits(benefits, advert);
  for (const [slug, evidence] of collect(
    skillEvidenceCandidates(advert),
    jobSkills,
    jobSkills.length,
    true,
  )) {
    if (s.size >= jobSkillLimit) break;
    if (!s.has(slug)) s.set(slug, evidence);
  }
  return {
    skill_slugs: [...s.keys()],
    benefit_slugs: b.benefit_slugs,
    attribute_evidence: { skills: Object.fromEntries(s), benefits: b.evidence },
  };
}

export function attributeTerms(slugs: readonly string[], kind: "skills" | "benefits") {
  return catalogue[kind]
    .filter((term) => slugs.includes(term.slug))
    .map(({ slug, title }) => ({ slug, title }));
}
