import { createHash } from "node:crypto";
import { canonicalUrl, publicUrl } from "./directory-url";
import { plainText } from "./directory-text";
import { sourceCrawler, type SourceTransport } from "./source-crawl";
import { SourceReadError, sourceConfigSchema, type SourceInput, type SourcePreview } from "./source-config";
import { sourceDocument, postingCard, closedAdvert, emptyVacancies } from "./source-posting";
import { parseSalary } from "./job-salary";
import {
  discoveryStateSchema,
  type DiscoveryState,
  type DiscoveryObservation,
  type DiscoveryPlanner,
  type DiscoveryTarget,
  type DiscoveryPlan,
} from "./source-discovery-types";
import type { SourceRenderer } from "./source-render";
import { parseSourceFeed, type FeedCard } from "./directory-sources";
import { advertClosingDate } from "./directory-lifecycle";

export function observeRecruitmentPage(html: string, url: string): DiscoveryObservation {
  const document = sourceDocument(html);
  const linkDocument = sourceDocument(html);
  const title = plainText(document.querySelector("title")?.textContent || "");
  const interactive =
    /\{\{|\bng-(?:app|repeat)|\bdata-bind=/i.test(html) ||
    [...document.querySelectorAll("input,button")].some((node) =>
      /keyword|job.?search/i.test(
        (node.getAttribute("name") || "") +
          " " +
          (node.getAttribute("id") || "") +
          " " +
          (node.textContent || "") +
          " " +
          (node.getAttribute("value") || ""),
      ),
    );
  const totals = [
    ...plainText(document.body.innerHTML).matchAll(
      /\b(\d{1,4})\s+(?:(?:matching )?(?:records|results)|vacancies|opportunities|job openings|jobs)\b/gi,
    ),
  ]
    .map((match) => Number(match[1]))
    .filter((count) => count <= 1500);
  for (const node of document.querySelectorAll(
    'script,style,noscript,svg,nav,footer,aside,input,textarea,select,button,[hidden],[aria-hidden="true"]',
  ))
    node.remove();
  for (const header of document.querySelectorAll("header"))
    if (!header.closest("main,article")) header.remove();
  const main = document.querySelector('main,[role="main"]') || document.body;
  const blocks: DiscoveryObservation["blocks"] = [];
  let characters = 0;
  let truncated = false;
  // Leaf blocks preserve source order and give the model stable, bounded ranges.
  for (const node of main.querySelectorAll("h1,h2,h3,h4,h5,p,li,td,dt,dd,blockquote,div")) {
    const own = node.cloneNode(true) as typeof node;
    // Keep direct text from mixed-content containers, such as an advert title
    // beside a nested description. Removing the whole parent loses that title.
    for (const child of own.querySelectorAll("h1,h2,h3,h4,h5,p,li,td,dt,dd,blockquote,div")) child.remove();
    const text = plainText(own.innerHTML);
    if (!text) continue;
    if (characters + text.length > 60000 || blocks.length >= 500) {
      truncated = true;
      continue;
    }
    characters += text.length;
    blocks.push({ id: blocks.length, text, heading: /^H[1-5]$/.test(node.tagName) });
  }
  if (!blocks.length) blocks.push({ id: 0, text: plainText(main.innerHTML).slice(0, 60000), heading: false });
  const links: DiscoveryObservation["links"] = [];
  const seen = new Set<string>();
  for (const node of linkDocument.querySelectorAll('a[href],iframe[src],link[rel="alternate"]')) {
    try {
      const value = node.getAttribute("href") || node.getAttribute("src") || "";
      if (/\{\{|\$\{|<%|%7b%7b/i.test(value)) continue;
      const target = publicUrl(value, url);
      if (seen.has(target.href) || /\.(?:jpe?g|png|gif|webp|svg|zip|mp4)$/i.test(target.pathname)) continue;
      seen.add(target.href);
      const label = plainText(
        node.innerHTML ||
          node.getAttribute("title") ||
          node.getAttribute("aria-label") ||
          "Embedded recruitment page",
      ).slice(0, 220);
      const context = plainText(
        (node.closest("li,tr,article,section") || node.parentElement)?.innerHTML || "",
      ).slice(0, 450);
      const id = node.getAttribute("id") || "",
        cls = (node.getAttribute("class") || "")
          .split(/\s+/)
          .find(
            (c) =>
              /job|vacan|opportun|position|career|next|card/i.test(c) && /^[A-Za-z_][\w-]{1,60}$/.test(c),
          );
      const selector = /^[A-Za-z_][\w-]{1,60}$/.test(id)
        ? "#" + id
        : cls
          ? node.tagName.toLowerCase() + "." + cls
          : "";
      links.push({ id: links.length, label, url: target.href, context, selector });
      if (links.length >= 350) break;
    } catch {
      /* Non-public and non-web links are not candidates. */
    }
  }
  return {
    url,
    title,
    blocks,
    links,
    truncated: truncated || characters >= 59000 || blocks.length >= 500 || links.length >= 350,
    reportedCount: Math.max(0, ...totals),
    interactive,
  };
}
const normal = (value: string) =>
  plainText(value)
    .normalize("NFKC")
    .replace(/[’‘]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[\u2010-\u2015]/g, "-")
    .replace(/\u00ad/g, "")
    .replace(/\s*-\s*/g, "-")
    .replace(/\b(\d{1,2})\s+(st|nd|rd|th)\b/gi, "$1$2")
    .toLowerCase();
const speculativeTitle =
  /register(?: your)? interest|sign up for (?:job|email) alerts|talent pool|expression of interest|speculative application/i;
function evidenced(value: { value: string; evidence: string }, text: string) {
  return value.value && value.evidence.length >= 3 && normal(text).includes(normal(value.evidence))
    ? value.value
    : "";
}
function evidencedDate(value: { value: string; evidence: string }, text: string, optional = false) {
  const raw = evidenced(value, text);
  // Undated archives must never get a fabricated current year or posting date.
  if (!raw || !/\b(?:19|20)\d{2}\b/.test(value.evidence)) return undefined;
  const date = new Date(raw);
  const dateEvidence = value.evidence.replace(/\b(\d{1,2})\s+(st|nd|rd|th)\b/gi, "$1$2");
  const tokens = [
    ...dateEvidence.matchAll(
      /\b\d{4}-\d{2}-\d{2}\b|\b\d{1,2}(?:st|nd|rd|th)?\s+[A-Za-z]+,?\s+\d{4}\b|\b[A-Za-z]+\s+\d{1,2}(?:st|nd|rd|th)?,?\s+\d{4}\b/gi,
    ),
  ];
  const observed =
    advertClosingDate(dateEvidence.replace(/([A-Za-z]),\s+(\d{4})/g, "$1 $2")) ||
    (tokens.length === 1 ? advertClosingDate("Closing date: " + tokens[0][0].replace(/,/g, "")) : null);
  if (
    !Number.isFinite(date.valueOf()) ||
    !observed ||
    observed.slice(0, 10) !== date.toISOString().slice(0, 10)
  ) {
    if (optional) return undefined;
    throw new SourceReadError("incomplete", "A proposed date did not match the date printed in the advert.");
  }
  const clock = value.evidence.match(/\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/i);
  if (clock) {
    const hour = Number(clock[1]),
      minute = Number(clock[2] || 0);
    if (hour >= 1 && hour <= 12 && minute < 60) {
      const timed = new Date(observed);
      timed.setUTCHours((hour % 12) + (clock[3].toLowerCase() === "pm" ? 12 : 0), minute, 0, 0);
      return timed.toISOString();
    }
  }
  return observed;
}
export function verifiedDiscoveryJobs(
  page: DiscoveryObservation,
  plan: DiscoveryPlan,
  organisation: string,
  now: Date,
  competingTitles = plan.jobs.map((job) => job.title),
) {
  const jobs: FeedCard[] = [];
  const firstTitle = page.blocks.findIndex((block) =>
    competingTitles.some((title) => normal(block.text).includes(normal(title))),
  );
  const introduction =
    firstTitle > 0
      ? page.blocks
          .slice(0, firstTitle)
          .map((block) => block.text)
          .join(" ")
      : "";
  // A clearly labelled common application window belongs to every role below it.
  // Dates inside another advert never supply this shared context.
  const sharedPeriod = introduction.match(
    /application period\s*:\s*[\s\S]*?[–-]\s*(\d{1,2}(?:st|nd|rd|th)?\s+[A-Za-z]+\s+\d{4}(?:[,\s]+\d{1,2}:\d{2}\s*(?:UTC|GMT|CET|CEST)?)?)/i,
  );
  const sharedDeadline = sharedPeriod ? advertClosingDate("Closing date: " + sharedPeriod[1]) : null;
  for (const proposed of plan.jobs) {
    if (speculativeTitle.test(proposed.title))
      throw new SourceReadError(
        "unsupported",
        "A speculative interest register or job alert is not a current vacancy.",
      );
    const blocks = page.blocks.filter((b) => b.id >= proposed.startBlock && b.id <= proposed.endBlock);
    const text = blocks.map((b) => b.text).join("\n");
    if (
      !blocks.length ||
      !normal(text).includes(normal(proposed.title)) ||
      !normal(text).includes(normal(proposed.advertEvidence)) ||
      text.length < 150 ||
      closedAdvert.test(text)
    )
      throw new SourceReadError(
        "incomplete",
        `The advert title or work evidence was absent from its selected source range: ${proposed.title}`,
      );
    if (
      competingTitles.some(
        (title) => normal(title) !== normal(proposed.title) && normal(text).includes(normal(title)),
      )
    )
      throw new SourceReadError(
        "incomplete",
        "The selected evidence overlaps another vacancy; its facts need a separate advert range.",
      );
    const volunteer =
      proposed.engagement === "Volunteer" &&
      proposed.engagementEvidence.length >= 3 &&
      normal(text).includes(normal(proposed.engagementEvidence));
    const fee = evidenced(proposed.fee, text) ? proposed.fee.evidence : "";
    const salaryEvidence = evidenced(proposed.salary, text);
    const salary = volunteer
      ? "Voluntary"
      : salaryEvidence
        ? parseSalary(proposed.salary.evidence, { defaultAnnual: false }).text
        : undefined;
    const proposedOrg = evidenced(proposed.organisation, text);
    const org = proposedOrg && normal(text).includes(normal(proposedOrg)) ? proposedOrg : organisation;
    if (!org) throw new SourceReadError("incomplete", "The opportunity's employer could not be verified.");
    const employerName = (value: string) =>
      normal(value)
        .replace(/\b(?:limited|ltd|plc|llc)\.?$/i, "")
        .trim();
    const compact = (value: string) => employerName(value).replace(/[^a-z0-9]/g, "");
    if (
      !employerName(text + " " + page.title).includes(employerName(org)) &&
      !compact(new URL(page.url).hostname).includes(compact(org))
    )
      throw new SourceReadError(
        "incomplete",
        "The advert does not identify the proposed employer; submitter context alone is insufficient.",
      );
    const closesAt = evidencedDate(proposed.closesAt, text) || sharedDeadline || undefined;
    if (page.url.toLowerCase().split("?")[0].endsWith(".pdf") && !closesAt)
      throw new SourceReadError(
        "incomplete",
        "The vacancy document has no dated closing evidence; it needs review before publication.",
      );
    const country = evidenced(proposed.country, text);
    const location = evidenced(proposed.location, text);
    // Inline listings often expose a full advert plus its own stable title link.
    // Use only an actual, unambiguous matching source link, never a model URL.
    const titleLinks = page.links.filter((link) => normal(link.label) === normal(proposed.title));
    const advertUrl = titleLinks.length === 1 ? titleLinks[0].url : page.url;
    const card = postingCard(
      {
        id:
          canonicalUrl(advertUrl) +
          "|" +
          normal(proposed.title).replace(/^(?:job title|job role|position|vacancy)\s*:\s*/, ""),
        url: advertUrl,
        title: proposed.title.replace(/\u2014/g, ", "),
        description: text.slice(0, 24000),
        organisation: org,
        location: normal(text).includes(normal(location)) ? location : undefined,
        country: /^[A-Z]{2}$/.test(country) ? country : undefined,
        salary,
        employmentType: volunteer ? "Volunteer" : undefined,
        closesAt,
        postedAt: evidencedDate(proposed.postedAt, text, true),
      },
      now,
    );
    card.source_content_kind = "advert";
    if (volunteer) card.salary_text = "Voluntary";
    if (fee) {
      // The grounded fee is retained separately so enrichment cannot omit it.
      Object.assign(card, {
        participation_fee: fee.replace(/\u2014/g, ", "),
        participation_fee_evidence: proposed.fee.evidence,
      });
    }
    card.feed_hash = createHash("sha256")
      .update(JSON.stringify({ ...card, posted_at: proposed.postedAt.value || null }))
      .digest("hex");
    jobs.push(card);
  }
  return jobs;
}

export async function discoverRecruitment(
  input: SourceInput,
  options: {
    transport?: SourceTransport;
    planner?: DiscoveryPlanner;
    renderer?: SourceRenderer;
    memory?: unknown;
    now?: Date;
    deadline?: number;
    pageBudget?: number;
  } = {},
) {
  const config = sourceConfigSchema.parse(input.config || {}),
    root = publicUrl(input.url).href;
  const now = options.now || new Date(),
    deadline = options.deadline || Date.now() + 100000;
  const parsed = discoveryStateSchema.safeParse(options.memory);
  const previous =
    parsed.success && canonicalUrl(parsed.data.root) === canonicalUrl(root) ? parsed.data : undefined;
  const continuing =
    previous &&
    previous.queue.length > 0 &&
    new Date(previous.cycleStartedAt).valueOf() > now.valueOf() - 86400000;
  const entry =
    previous && !previous.issues.length ? previous.recipes.find((r) => r.kind === "listing") : undefined;
  const state: DiscoveryState = continuing
    ? structuredClone(previous)
    : {
        version: 1,
        root,
        cycleStartedAt: now.toISOString(),
        queue: [
          {
            url: entry?.url || root,
            purpose: "page",
            render: entry?.render || false,
            clicks: 0,
            attempts: 0,
          },
        ],
        visited: [],
        seenIds: [],
        recipes: previous?.recipes || [],
        issues: [],
        verified: false,
        feedWindow: false,
        phase: "discovering",
        expectedCount: 0,
        excludedUrls: [],
        seenUrls: [],
      };
  const crawler = sourceCrawler(
    [new URL(root).origin, ...config.allowedOrigins],
    options.transport,
    deadline,
    true,
  );
  for (const target of state.queue) crawler.permitLinkedOrigin(target.url);
  const planner = options.planner || (await import("./source-discovery-model")).planRecruitmentPage;
  const render = options.renderer || (await import("./source-render")).renderRecruitmentPage;
  const items: FeedCard[] = [],
    renderWarnings: string[] = [],
    visited = new Set(state.visited),
    seenIds = new Set(state.seenIds);
  const seenUrls = new Set(state.seenUrls);
  const key = (t: DiscoveryTarget) => canonicalUrl(t.url) + `|${t.render ? "render" : "html"}|${t.clicks}`;
  let pages = 0;
  const enqueue = (t: DiscoveryTarget) => {
    if (!visited.has(key(t)) && !state.queue.some((q) => key(q) === key(t))) {
      if (state.queue.length >= 1500)
        throw new SourceReadError("incomplete", "The recruitment discovery exceeded its vacancy budget.");
      state.queue.push(t);
    }
  };
  while (state.queue.length && pages < (options.pageBudget || 6) && Date.now() < deadline - 15000) {
    const target = state.queue.shift()!;
    if (visited.has(key(target))) continue;
    pages++;
    try {
      crawler.permitLinkedOrigin(target.url);
      let html: string,
        url: string,
        more = false;
      let resourceErrors: string[] = [];
      if (target.render) {
        const page = await render(target.url, crawler, deadline, target.clicks);
        html = page.html;
        url = page.url;
        more = page.more;
        resourceErrors = page.resourceErrors || [];
        renderWarnings.push(...resourceErrors.slice(0, Math.max(0, 10 - renderWarnings.length)));
      } else {
        const page = await crawler.read(target.url);
        url = page.url;
        html = page.text;
        if (/^\s*(?:<\?xml[^>]*>\s*)?<(?:rss|feed)\b/i.test(html)) {
          const feed = parseSourceFeed(html, url, new Date(state.cycleStartedAt));
          if (feed.items.length > 1500)
            throw new SourceReadError(
              "incomplete",
              "The linked feed exceeds the bounded vacancy budget. Its previous jobs are preserved.",
            );
          for (const item of feed.items) {
            item.source_content_kind = "feed";
            seenUrls.add(canonicalUrl(item.source_url));
            if (!seenIds.has(item.feed_id)) {
              items.push(item);
              seenIds.add(item.feed_id);
            }
          }
          state.verified = true;
          state.feedWindow = true;
          visited.add(key(target));
          // A linked feed is an additional source of adverts, not evidence that
          // its bounded recent-items window covers the whole recruitment board.
          if (canonicalUrl(target.url) === canonicalUrl(root))
            state.recipes = [
              ...state.recipes.filter((r) => r.url !== url),
              { url, render: false, kind: "listing" as const, jobLinkSelector: "", nextSelector: "" },
            ].slice(-20);
          continue;
        }
        if (/application\/pdf/i.test(page.contentType)) {
          const { getDocumentProxy, extractText } = await import("unpdf");
          const pdf = await getDocumentProxy(new Uint8Array(page.body), { maxImageSize: 16777216 });
          try {
            if (pdf.numPages > 30)
              throw new SourceReadError("incomplete", "This vacancy PDF exceeds the page budget.");
            const result = await extractText(pdf, { mergePages: true });
            html =
              "<main><p>" +
              result.text.replace(/[<>&]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;" })[c]!) +
              "</p></main>";
          } finally {
            await pdf.loadingTask.destroy();
          }
        }
      }
      const page = observeRecruitmentPage(html, url);
      if (target.purpose === "job" && closedAdvert.test(page.blocks.map((b) => b.text).join(" "))) {
        state.excludedUrls = [...new Set([...state.excludedUrls, canonicalUrl(target.url)])];
        visited.add(key(target));
        continue;
      }
      page.previousRecipe = state.recipes.find((r) => canonicalUrl(r.url) === canonicalUrl(page.url));
      const plan = await planner(page, target.purpose, config.organisation || input.name || "", deadline);
      if (
        plan.jobs.length &&
        plan.jobs.every(
          (job) =>
            speculativeTitle.test(job.title) &&
            normal(page.blocks.map((b) => b.text).join(" ")).includes(normal(job.title)),
        )
      ) {
        if (target.purpose !== "job")
          throw new SourceReadError(
            "unsupported",
            "This page collects interest in future roles rather than advertising a current vacancy.",
          );
        state.excludedUrls = [...new Set([...state.excludedUrls, canonicalUrl(target.url)])];
        visited.add(key(target));
        continue;
      }
      if (
        plan.kind === "non_job" &&
        target.purpose === "job" &&
        plan.evidence &&
        normal(page.blocks.map((b) => b.text).join(" ")).includes(normal(plan.evidence))
      ) {
        state.excludedUrls = [...new Set([...state.excludedUrls, canonicalUrl(target.url)])];
        visited.add(key(target));
        continue;
      }
      // Empty-state templates can exist before a public search is run. They
      // cannot establish that a JavaScript search board has no vacancies.
      if (plan.kind === "empty" && !target.render && page.interactive) {
        enqueue({ ...target, url, render: true, attempts: 0 });
        state.verified = true;
        visited.add(key(target));
        continue;
      }
      if (plan.kind === "listing" && page.reportedCount)
        state.expectedCount = Math.max(state.expectedCount, page.reportedCount);
      const found: FeedCard[] = [];
      const numericJobLinks = page.links.filter((link) =>
        /(?:\/(?:jobs?|vacancies|positions?|requisitions?)\/(?:details\/)?\d+(?:\/|$)|[?&](?:jobid|vacancyid|requisitionid)=\d+)/i.test(
          new URL(link.url).pathname + new URL(link.url).search,
        ),
      );
      const ownLinkJobs = new Set<DiscoveryPlan["jobs"][number]>();
      for (const proposed of plan.jobs) {
        if (plan.kind !== "advert" && numericJobLinks.length) continue;
        if (plan.kind !== "advert") {
          const title = normal(proposed.title);
          const links = page.links.filter((link) => {
            const label = normal(link.label);
            return (
              label.length >= 12 &&
              (title === label || title.startsWith(label + " ") || label.startsWith(title + " ")) &&
              canonicalUrl(link.url) !== canonicalUrl(page.url)
            );
          });
          if (links.length === 1) {
            crawler.permitLinkedOrigin(links[0].url);
            enqueue({ url: links[0].url, purpose: "job", render: false, clicks: 0, attempts: 0 });
            ownLinkJobs.add(proposed);
            continue;
          }
        }
        try {
          found.push(
            ...verifiedDiscoveryJobs(
              page,
              { ...plan, jobs: [proposed] },
              config.organisation || input.name || "",
              new Date(state.cycleStartedAt),
              plan.jobs.map((job) => job.title),
            ),
          );
        } catch (error) {
          state.issues.push({
            url: page.url,
            reason: (error instanceof Error ? error.message : "Advert verification failed.").slice(0, 500),
          });
        }
      }
      for (const item of found) {
        seenUrls.add(canonicalUrl(item.source_url));
        if (!seenIds.has(item.feed_id)) {
          items.push(item);
          seenIds.add(item.feed_id);
        }
      }
      let followed = ownLinkJobs.size;
      if (plan.kind === "listing" || plan.kind === "empty") {
        // Stable numeric vacancy links are source evidence even when a template
        // labels every link "More info" instead of repeating the role title.
        for (const link of numericJobLinks) {
          const u = publicUrl(link.url);
          crawler.permitLinkedOrigin(u.href);
          enqueue({ url: u.href, purpose: "job", render: false, clicks: 0, attempts: 0 });
          followed++;
        }
      }
      for (const follow of plan.follow) {
        // An individual advert is already the opportunity. Optional PDFs,
        // application forms and related-role links must not turn it into a crawl.
        if (plan.kind === "advert" && found.length > 0) continue;
        const link = page.links.find((l) => l.id === follow.linkId);
        if (!link)
          throw new SourceReadError(
            "incomplete",
            "Recruitment discovery referenced a link absent from the source.",
          );
        const u = publicUrl(link.url);
        if (
          /\.(?:pdf|docx?)$/i.test(u.pathname) &&
          found.some((job) => {
            const words = normal(job.title)
              .replace(/['’]/g, "")
              .replace(/^(?:job title|job role|position|vacancy)\s*:\s*/, "")
              .split(/[^\p{L}\p{N}]+/u)
              .filter((word) => word && !["and", "the", "a"].includes(word));
            const name = decodeURIComponent(u.pathname.split("/").at(-1) || "")
              .toLowerCase()
              .replace(/[^\p{L}\p{N}]+/gu, " ");
            return words.length >= 2 && words.every((word) => name.split(" ").includes(word));
          })
        )
          continue;
        if (/(?:login|sign-in|register|privacy|donat|checkout|cart)/i.test(u.pathname)) continue;
        crawler.permitLinkedOrigin(u.href);
        enqueue({ url: u.href, purpose: follow.purpose, render: false, clicks: 0, attempts: 0 });
        followed++;
      }
      if (plan.needsRendering && !target.render) enqueue({ ...target, url, render: true, attempts: 0 });
      else if (plan.needsRendering)
        throw new SourceReadError(
          "incomplete",
          "The rendered recruitment page did not expose verifiable vacancies." +
            (resourceErrors.length ? " " + resourceErrors.join("; ").slice(0, 350) : ""),
        );
      if (more) {
        if (target.clicks >= 100)
          throw new SourceReadError(
            "incomplete",
            "The recruitment pagination exceeded its bounded click budget.",
          );
        enqueue({ ...target, url: target.url, clicks: target.clicks + 1, render: true, attempts: 0 });
      }
      if (plan.kind === "empty" && !followed && !found.length) {
        if (
          !plan.evidence ||
          !normal(page.blocks.map((b) => b.text).join(" ")).includes(normal(plan.evidence))
        )
          throw new SourceReadError("incomplete", "An empty board was not supported by source evidence.");
        // A conditional message or lack of visible roles can establish a
        // recruitment source without proving that old jobs should be withdrawn.
        if (
          !emptyVacancies.test(plan.evidence) &&
          !/\b(?:not|no longer)\b.{0,60}\b(?:recruiting|hiring)\b/i.test(plan.evidence)
        )
          state.phase = "watching";
      }
      if (plan.kind === "non_job" && !followed && !found.length)
        throw new SourceReadError(
          "unsupported",
          `This page does not advertise a job or recruitment opportunity. ${plan.evidence.slice(0, 240)}`,
        );
      if (!found.length && !followed && !plan.needsRendering && !more && plan.kind !== "empty")
        throw new SourceReadError(
          "incomplete",
          "Recruitment content was identified but no complete advert or further vacancy link could be verified.",
        );
      state.verified ||= found.length > 0 || followed > 0 || plan.kind === "empty";
      if (
        page.truncated &&
        plan.kind !== "hub" &&
        !(plan.kind === "listing" && followed > 0 && page.links.length < 350)
      )
        state.issues.push({
          url: page.url,
          reason: "The recruitment page exceeded its text or link budget; its previous jobs are preserved.",
        });
      // Only retain selectors that actually select the proposed links. They are
      // hints for rediscovery, never generated code or a publication bypass.
      if (plan.kind === "listing" || plan.kind === "hub" || plan.kind === "empty") {
        const dom = sourceDocument(html);
        const valid = (selector: string) => {
          try {
            return !!selector && selector.length <= 300 && dom.querySelectorAll(selector).length > 0;
          } catch {
            return false;
          }
        };
        const recipe = {
          url,
          render: target.render,
          kind: plan.kind === "empty" ? ("listing" as const) : plan.kind,
          jobLinkSelector: valid(plan.jobLinkSelector) ? plan.jobLinkSelector : "",
          nextSelector: valid(plan.nextSelector) ? plan.nextSelector : "",
        };
        state.recipes = [...state.recipes.filter((r) => r.url !== url), recipe].slice(-20);
      }
      visited.add(key(target));
    } catch (error) {
      const reason = (error instanceof Error ? error.message : "Recruitment page could not be read.").slice(
        0,
        500,
      );
      if (
        target.url === root &&
        /HTTP (404|410)/.test(reason) &&
        /\/(?:jobs?|careers?|vacancies|employment)\/?$/i.test(new URL(root).pathname)
      ) {
        visited.add(key(target));
        enqueue({ url: new URL(root).origin + "/", purpose: "page", render: false, clicks: 0, attempts: 0 });
        continue;
      }
      if (
        target.url !== root &&
        target.url === entry?.url &&
        !visited.size &&
        /404|does not advertise/.test(reason)
      ) {
        enqueue({ url: root, purpose: "page", render: false, clicks: 0, attempts: 0 });
        continue;
      }
      const blocked =
        /HTTP (401|403|406|429)|robots|access challenge|reuse|permission|does not advertise/i.test(reason);
      if (!blocked && target.attempts < 2) {
        enqueue({ ...target, attempts: target.attempts + 1, lastError: reason });
        break;
      }
      state.issues.push({ url: target.url, reason });
    }
  }
  state.visited = [...visited];
  if (state.issues.length > 50)
    state.issues = [
      ...state.issues.slice(0, 49),
      {
        url: root,
        reason:
          "Further recruitment issues exceeded the diagnostic limit. Previous jobs remain preserved while this source needs review.",
      },
    ];
  state.seenIds = [...seenIds];
  state.seenUrls = [...seenUrls];
  if (
    !state.queue.length &&
    !state.issues.length &&
    state.expectedCount > seenUrls.size + state.excludedUrls.length
  )
    state.issues.push({
      url: root,
      reason: `The recruitment page reports ${state.expectedCount} opportunities but only ${seenIds.size} could be verified. Previous listings are preserved until the remaining results can be checked.`,
    });
  if (!state.verified && !items.length && (state.issues.length || !state.queue.length))
    throw new SourceReadError(
      "unsupported",
      state.issues[0]?.reason || "No verifiable recruitment opportunities were found.",
    );
  const complete = state.queue.length === 0 && state.issues.length === 0 && state.phase !== "watching";
  const preview: SourcePreview = {
    kind: "adaptive",
    checkedAt: now.toISOString(),
    count: items.length,
    liveCount: items.filter((j) => !j.closes_at || new Date(j.closes_at) > now).length,
    pages,
    complete,
    coverage: state.feedWindow ? "rolling" : "snapshot",
    url: root,
    jobs: items.slice(0, 10).map((j) => ({
      title: j.title,
      organisation: j.organisation_name,
      location: j.location_text,
      url: j.source_url,
      closesAt: j.closes_at || null,
    })),
    adaptive: state,
    ...(renderWarnings.length ? { renderWarnings } : {}),
    ...(state.issues.length
      ? {
          message: state.issues
            .map((i) => i.reason)
            .join("; ")
            .slice(0, 800),
        }
      : {}),
  };
  return { name: input.name || config.organisation || new URL(root).hostname, items, preview };
}
