import catalogue from "./job-attribute-catalogue.json";
import { plainText } from "./directory-text";

export const jobBenefitLimit = catalogue.benefits.length;
const normalise = (text: string) =>
  plainText(text)
    .normalize("NFKC")
    .toLocaleLowerCase("en-GB")
    .replace(/&/g, " and ")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

// Recognise advertised packages, including international wording, without
// interpreting generic 'holidays', 'accommodation' or 'training' as benefits.
const patterns: Record<string, RegExp> = {
  "flexible-working":
    /\b(?:flexitime|flexi[- ]time|flexible (?:working|hours|schedule|work arrangements)|hybrid working|remote working|remote[- ]friendly work|home working|work(?:ing)? from home)\b/i,
  "paid-leave":
    /\b(?:annual leave|paid (?:leave|holidays?|vacations?|time off)|holiday (?:allowance|entitlement)|vacation (?:days|leave|allowance)|\d+ (?:days|weeks|hours)(?: of)? (?:holiday|vacation|annual leave)|PTO)\b/i,
  pension:
    /\b(?:pensions?|retirement (?:plans?|schemes?|benefits?|savings)|401\s*\(?\s*k\s*\)?|superannuation)\b/i,
  "health-cover":
    /\b(?:health(?:care| care)? (?:insurance|cover(?:age)?|plans?|benefits?)|medical (?:insurance|cover(?:age)?|plans?)|dental (?:insurance|cover(?:age)?|plans?)|private healthcare|health cash plan|medical,? (?:and )?dental)\b/i,
  "wellbeing-support":
    /\b(?:(?:employee|member) assistance(?: (?:programme|program))?|EAP|well[- ]?being (?:support|programme|program|allowance|benefits?)|counselling (?:service|support)|mental health (?:support|services))\b/i,
  "training-development":
    /\b(?:professional development|training (?:opportunities|allowance|budgets?)|training and [a-z-]+ budgets?|learning (?:budget|allowance)|funded training|career development|tuition (?:reimbursement|waiver|assistance)|paid training|training (?:is |will be )?provided|CPD (?:budget|allowance|opportunities|support)|development opportunities)\b/i,
  "family-leave":
    /\b(?:(?:paid|enhanced) )?(?:parental|maternity|paternity|adoption|family) (?:leave|pay)\b/i,
  "paid-sick-leave":
    /\b(?:paid sick leave|sick pay|paid sickness|sickness allowance|paid annual and sick leave)\b/i,
  "life-assurance": /\b(?:life assurance|life insurance|death[- ]in[- ]service)\b/i,
  "travel-support":
    /\b(?:cycle[- ]to[- ]work|travel allowance|commuting allowance|season[- ]ticket loan|transport allowance|commuter benefits)\b/i,
  "relocation-support": /\brelocation (?:allowance|assistance|support|package|expenses)\b/i,
  "visa-support":
    /\b(?:visa sponsorship|visa support|work permit assistance|sponsor(?:ing)? (?:a |your )?visa)\b/i,
  accommodation:
    /\b(?:staff accommodation|provided accommodation|accommodation (?:is |will be )?provided|housing(?: allowance)?)\b/i,
  "employee-discounts":
    /\b(?:employee discounts?|staff discounts?|discounts on|discounted (?:gym )?membership|free (?:zoo |park )?(?:entry|admission))\b/i,
  "bonus-scheme":
    /\b(?:annual bonus|performance(?:[- ]related)? bonus|bonus scheme|profit[- ]sharing|discretionary bonus)\b/i,
};
const sectionStart =
  /\b(?:our benefits|benefits package|benefits include|what we offer|salary and benefits|compensation and benefits|employee benefits include|we offer(?: the following)?)\b|\bbenefits\s*:/gi;
const sectionEnd =
  /\b(?:responsibilities|essential functions|qualifications|requirements|how to apply|to apply|application process|equal opportunity|EEO statement|accessibility statement|work eligibility|location and schedule)\b/gi;
const conditional =
  /\b(?:may|might|subject to|depending on|eligible|eligibility|after (?:probation|\d+)|if eligible)\b/i;

function excluded(text: string) {
  const value = normalise(text)
    .replace(/\bno (?:(?:prior|previous|relevant) )?experience (?:is )?(?:necessary|required|needed)\b/g, "")
    .replace(/\b(?:at )?no (?:cost|charge|fees?)\b/g, "")
    .replace(/\bwithout (?:any )?(?:cost|charge|fees?|employee contributions?)\b/g, "")
    .replace(/\bnot (?:only|limited to)\b/g, "");
  return /\b(?:no|none|not|without|unavailable|cannot|can t|don t|doesn t|unable to|ineligible|unpaid)\b/.test(
    value,
  );
}

function inBenefitsSection(source: string, position: number) {
  const before = source.slice(Math.max(0, position - 2500), position);
  const start = [...before.matchAll(sectionStart)].at(-1)?.index ?? -1;
  const end = [...before.matchAll(sectionEnd)].at(-1)?.index ?? -1;
  return start > end;
}

function clauses(source: string) {
  return [...source.matchAll(/(?:(?<=\d)\.(?=\d)|[^.!?;\n])+/g)]
    .flatMap((match) => {
      const parts = match[0].split(/\b(?:but|however|whereas)\b(?!\s*(?:only|after|subject to|depending))/i);
      let offset = 0;
      return parts.map((part) => {
        const index = match[0].indexOf(part, offset);
        offset = index + part.length;
        return { text: part, start: match.index + index };
      });
    })
    .filter((clause) => clause.text.trim());
}

function offered(slug: string, source: string, clause: { text: string; start: number }) {
  const match = patterns[slug]?.exec(clause.text);
  if (!match || excluded(clause.text)) return false;
  const roleDenials = clauses(source)
    .map((part) => part.text)
    .filter((part) =>
      /\b(?:this|the) (?:temporary |seasonal |part[- ]time |casual )?(?:role|position|post).{0,65}\b(?:not eligible|ineligible|not entitled|does not (?:include|offer|provide)|no benefits)\b/i.test(
        part,
      ),
    );
  if (
    roleDenials.some(
      (denial) =>
        patterns[slug].test(denial) ||
        /\b(?:any benefits|benefits package|no benefits|employee benefits|staff benefits)\b/i.test(denial),
    )
  )
    return false;
  const before = clause.text.slice(Math.max(0, match.index - 100), match.index);
  const around = clause.text.slice(Math.max(0, match.index - 100), match.index + match[0].length + 120);
  if (
    slug === "accommodation" &&
    /^\s*(?:but|however)\b[^.!?;]{0,100}\b(?:own expense|own cost|must pay|charges?|fees?|deducted)\b/i.test(
      source.slice(clause.start + clause.text.length),
    )
  )
    return false;
  if (
    slug === "accommodation" &&
    /\bhousing (?:development|market|policy|strategy|supply|projects?)\b|\b(?:housing|accommodation)\s*:\s*n\/?a\b/i.test(
      around,
    )
  )
    return false;
  if (
    slug === "training-development" &&
    /\bbusiness\s+$/i.test(before) &&
    /^development opportunities$/i.test(match[0])
  )
    return false;
  if (slug === "flexible-working" && /\b(?:most|some) (?:of )?(?:our )?roles\b/i.test(clause.text))
    return false;
  // A duty dealing with somebody else's benefits is not a benefit for this role.
  if (
    /\b(?:administer\w*|administration of|process(?:ing)?|manage(?:ment|s|d|ing)?|oversee\w*|advis(?:e|ing)|advice on|coordinat\w*)\b/i.test(
      before,
    )
  )
    return false;
  if (
    /\b(?:clients?|customers?|households?|patients?|visitors?|beneficiaries)\b/i.test(around) &&
    !/\b(?:employees?|staff|you|your)\b/i.test(around)
  )
    return false;
  if (
    /\b(?:you will|you(?:'|’)ll|responsible for|duties include).{0,65}\b(?:deliver|provide|arrange|support|ensure)\b/i.test(
      before,
    )
  )
    return false;
  if (slug === "family-leave" && /\b(?:cover(?:ing)?|replacement|absence|backfill)\b/i.test(around))
    return false;
  if (
    slug === "flexible-working" &&
    /\b(?:must|willing|require[ds]?|expected|ability to).{0,70}\b(?:flexible|work)\b/i.test(around)
  )
    return false;
  if (
    ["accommodation", "travel-support"].includes(slug) &&
    /\b(?:business (?:travel|trips)|work[- ]related travel|mileage|reimburse\w*|reasonable accommodation|accommodation requests?|own (?:cost|expense)|charges?|deducted|fees?)\b/i.test(
      around.replace(/\bno (?:charge|fees?)\b/gi, ""),
    )
  )
    return false;
  const section = inBenefitsSection(source, clause.start + match.index);
  const explicit =
    /\b(?:we (?:offer|provide|pay|fund|cover|contribute)|offers?|provides?|you (?:will|can|may) (?:receive|access|enjoy)|you(?:'|’)ll (?:receive|have|enjoy)|employees? (?:receive|can|are)|(?:is|are|will be) (?:offered|provided|available|covered|paid)|(?:eligible|entitled|access) (?:for|to)|benefits? (?:include|package))\b/i.test(
      clause.text,
    );
  const specific =
    /\b(?:paid (?:leave|holidays?|vacations?|time off|sick)|\d+ (?:days|weeks|hours).{0,45}(?:annual leave|holiday|vacation)|(?:contributory|company|employer) pension|employee assistance (?:programme|program)|enhanced (?:maternity|paternity|parental|adoption) leave|sick pay|flexitime|cycle[- ]to[- ]work)\b/i.test(
      clause.text,
    );
  return section || explicit || specific;
}

function selectionEvidence(slug: string, quote: string, source: string) {
  const normal = normalise(quote);
  if (
    quote.length > 240 ||
    normal.length < 3 ||
    !normalise(source).includes(normal) ||
    !patterns[slug].test(quote)
  )
    return null;
  for (const clause of clauses(source)) {
    if (!normalise(clause.text).includes(normal) || !offered(slug, source, clause)) continue;
    // Keep conditions with the claim, even when the AI cropped its quote.
    if (conditional.test(clause.text) && !conditional.test(quote)) continue;
    return plainText(quote);
  }
  return null;
}

export function groundedJobBenefits(input: unknown, advert: string) {
  const source = plainText(advert);
  const evidence = new Map<string, string>();
  for (const item of Array.isArray(input) ? input : []) {
    if (
      !item ||
      typeof item !== "object" ||
      typeof item.slug !== "string" ||
      !Object.hasOwn(patterns, item.slug) ||
      typeof item.evidence !== "string"
    )
      continue;
    const quote = selectionEvidence(item.slug, item.evidence, source);
    if (quote) evidence.set(item.slug, quote);
  }
  for (const clause of clauses(source)) {
    for (const { slug } of catalogue.benefits) {
      if (evidence.has(slug) || !offered(slug, source, clause)) continue;
      const match = patterns[slug].exec(clause.text)!;
      let quote = clause.text.trim();
      if (quote.length > 240) {
        let begin = Math.max(0, match.index - 65);
        while (begin > 0 && !/\s/.test(clause.text[begin - 1])) begin--;
        let end = Math.min(clause.text.length, begin + 235);
        while (
          end < clause.text.length &&
          end > match.index + match[0].length &&
          !/\s/.test(clause.text[end])
        )
          end--;
        quote = clause.text.slice(begin, end).trim();
      }
      const supported = selectionEvidence(slug, quote, source);
      if (supported) evidence.set(slug, supported);
    }
  }
  return { benefit_slugs: [...evidence.keys()], evidence: Object.fromEntries(evidence) };
}
