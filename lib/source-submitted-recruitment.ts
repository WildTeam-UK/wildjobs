import { publicUrl } from "./directory-url";
import { plainText } from "./directory-text";
import { advertClosingDate } from "./directory-lifecycle";
import { closingDate } from "./directory-lifecycle";
import { SourceReadError } from "./source-config";
import { advertPosting, postingCard, sourceDocument } from "./source-posting";
import type { RecruitmentPage, RecruitmentReader } from "./source-adapters";
import type { FeedCard } from "./directory-sources";

// Public recruitment widgets expose complete, paginated data even when their
// initial HTML contains an empty shell. Never interpret that shell as zero jobs.
export async function readSubmittedRecruitment({
  first,
  read,
  organisation,
  now,
}: {
  first: RecruitmentPage;
  read: RecruitmentReader;
  organisation: string;
  now?: Date;
}): Promise<{ items: FeedCard[]; kind: string; url: string } | null> {
  const start = new URL(first.url),
    host = start.hostname.replace(/^www\./, "");
  if (host === "recruitment.cezannehr.com" && /^\/job\/application\/[\w-]+\/?$/.test(start.pathname)) {
    const slug = start.pathname.split("/").filter(Boolean).at(-1)!;
    const response = await read("https://gateway.server.occupop.com/graphql", {
      method: "POST",
      body: JSON.stringify({
        query:
          "query($uuid:String!){careersPage{getJob(uuid:$uuid){title uniqueSlug uuid closedForApplicants description period contract publishedAt closeDate workplace isActive salary{type period start end details} hiringCompany{name} location{city cityFullName country countryShort state}}}}",
        variables: { uuid: slug },
      }),
    });
    const result = JSON.parse(response.text),
      job = result.data?.careersPage?.getJob;
    if (
      result.errors?.length ||
      !job ||
      job.uniqueSlug !== slug ||
      !job.uuid ||
      !job.title ||
      typeof job.closedForApplicants !== "boolean" ||
      typeof job.isActive !== "boolean"
    )
      throw new SourceReadError("incomplete", "The public Cezanne advert could not be verified.");
    if (!job.isActive || job.closedForApplicants) return { items: [], kind: "cezanne", url: first.url };
    const description = plainText(job.description || "");
    if (description.length < 120 || !job.hiringCompany?.name)
      throw new SourceReadError("incomplete", "The Cezanne advert is missing its employer or description.");
    const iso = (v: unknown) =>
      typeof v === "string" && /^\d{4}-\d\d-\d\d[ T]\d\d:\d\d:\d\d$/.test(v)
        ? v.replace(" ", "T") + "Z"
        : undefined;
    return {
      kind: "cezanne",
      url: first.url,
      items: [
        postingCard(
          {
            id: job.uuid,
            url: first.url,
            title: plainText(job.title),
            description,
            organisation: plainText(job.hiringCompany.name),
            location: job.location?.cityFullName,
            country: job.location?.countryShort,
            remote: job.workplace,
            employmentType: [
              job.period === "Fulltime" ? "Full time" : job.period === "Parttime" ? "Part time" : "",
              job.contract,
            ]
              .filter(Boolean)
              .join(" "),
            postedAt: iso(job.publishedAt),
            closesAt: iso(job.closeDate),
          },
          now,
        ),
      ],
    };
  }
  if (host === "wwfchina.org" && /^\/zh\/jobs\/?$/.test(start.pathname)) {
    const items: FeedCard[] = [],
      seen = new Set<number>();
    let expected: number | undefined;
    for (let page = 1; page <= 10; page++) {
      const response = await read(new URL("/api/wwf/jobs", start).toString(), {
        method: "POST",
        body: JSON.stringify({ page, per_page: 20, keywords: "" }),
      });
      const result = JSON.parse(response.text);
      const data = result.data;
      if (
        result.code !== 1 ||
        !Array.isArray(data?.data) ||
        !Number.isSafeInteger(data.total) ||
        data.current_page !== page ||
        !Number.isSafeInteger(data.last_page) ||
        data.last_page < page ||
        data.last_page > 10 ||
        (expected !== undefined && data.total !== expected)
      )
        throw new SourceReadError("incomplete", "WWF China returned an incomplete or changing vacancy list.");
      expected = data.total;
      for (const entry of data.data) {
        if (!Number.isSafeInteger(entry.id) || entry.id < 1 || !entry.title || seen.has(entry.id))
          throw new SourceReadError("incomplete", "WWF China returned an invalid or repeated vacancy.");
        seen.add(entry.id);
        const url = new URL(`/zh/jobs/${entry.id}`, start).toString();
        const detail = await read(url),
          dom = sourceDocument(detail.text);
        const section = dom.querySelector("#jobs_detail");
        const description = plainText(section?.innerHTML || "");
        if (description.length < 120)
          throw new SourceReadError("incomplete", "A WWF China vacancy description could not be read.");
        const location = [...(section?.querySelectorAll("p") || [])]
          .map((p) => plainText(p.innerHTML))
          .find((p) => /^Location\s*:/i.test(p))
          ?.replace(/^Location\s*:\s*/i, "");
        items.push(
          postingCard(
            {
              id: url,
              url,
              title: plainText(entry.title),
              description,
              organisation: organisation || "WWF China",
              location,
              country: "CN",
              // start_date is not labelled datePosted. Undated current vacancies use
              // first observation rather than inventing a publication date/deadline.
              closesAt: entry.end_date || advertClosingDate(description),
            },
            now,
          ),
        );
      }
      if (page === data.last_page) {
        if (seen.size !== expected)
          throw new SourceReadError("incomplete", "WWF China pagination did not return every vacancy.");
        return { items, kind: "wwf-china", url: first.url };
      }
      if (!data.data.length) throw new SourceReadError("incomplete", "WWF China pagination ended early.");
    }
  }
  if (host === "jobtrain.co.uk" && /^\/[\w-]+\/Home\/Job\/?$/i.test(start.pathname)) {
    const dom = sourceDocument(first.text);
    const endpoint = publicUrl(
      dom.querySelector("#requestUrl")?.getAttribute("data-request-url") || "",
      first.url,
    );
    if (endpoint.origin !== start.origin || !/^\/[\w-]+\/Home\/_JobCard$/i.test(endpoint.pathname))
      throw new SourceReadError("incomplete", "Jobtrain's public vacancy endpoint was not found.");
    const links = new Map<string, string>();
    let total: number | undefined;
    for (let skip = 0; skip < 84; skip += 12) {
      endpoint.searchParams.set("Skip", String(skip));
      const page = await read(endpoint.toString()),
        cards = sourceDocument(page.text);
      const count = Number(cards.querySelector("#totalMatchRecords")?.getAttribute("value"));
      const current = Number(cards.querySelector("#totalCurrentRecords")?.getAttribute("value"));
      if (
        !cards.querySelector("#totalMatchRecords") ||
        !cards.querySelector("#totalCurrentRecords") ||
        !Number.isSafeInteger(count) ||
        count < 0 ||
        count > 84 ||
        !Number.isSafeInteger(current) ||
        current < 0 ||
        current > 12 ||
        current !== Math.min(12, count - skip) ||
        (total !== undefined && count !== total)
      )
        throw new SourceReadError("incomplete", "Jobtrain returned an incomplete or changing vacancy list.");
      total = count;
      const batch = new Map<string, string>();
      for (const anchor of cards.querySelectorAll("a[href]")) {
        const url = publicUrl(anchor.getAttribute("href")!, first.url);
        if (
          url.origin === start.origin &&
          /\/Job\/JobDetail$/i.test(url.pathname) &&
          /^\d+$/.test(url.searchParams.get("JobId") || "")
        )
          batch.set(url.searchParams.get("JobId")!, url.toString());
      }
      if (batch.size !== current || [...batch.keys()].some((id) => links.has(id)))
        throw new SourceReadError("incomplete", "Jobtrain pagination omitted or repeated vacancies.");
      for (const [id, url] of batch) links.set(id, url);
      if (links.size === total) break;
      if (!current || skip + 12 >= 84)
        throw new SourceReadError("incomplete", "Jobtrain pagination ended before all vacancies were read.");
    }
    const items: FeedCard[] = [];
    for (const url of links.values()) {
      const detail = await read(url),
        posting = advertPosting(detail.text, detail.url, organisation);
      if (!posting || posting.description.length < 120)
        throw new SourceReadError("incomplete", "A listed Jobtrain advert could not be read in full.");
      items.push(postingCard(posting, now));
    }
    return { items, kind: "jobtrain", url: first.url };
  }
  if (host === "planetpatrol.co" && /^\/job-opportunities\/?$/.test(start.pathname)) {
    const dom = sourceDocument(first.text),
      items: FeedCard[] = [];
    for (const heading of dom.querySelectorAll("h2")) {
      const title = plainText(heading.innerHTML);
      if (!/\b(?:manager|officer|coordinator|director|assistant|intern|consultant)\b/i.test(title)) continue;
      const section = heading.closest(".e-parent,section");
      const posting =
        section &&
        advertPosting(`<main><h1>${title}</h1>${section.innerHTML}</main>`, first.url, organisation);
      if (!posting)
        throw new SourceReadError("incomplete", "A Planet Patrol vacancy section could not be read.");
      items.push(
        postingCard(
          {
            ...posting,
            id: first.url + "|" + title,
            closesAt: posting.closesAt || inlineDeadline(posting.description, now || new Date()),
            location: /\bRemote\b/.test(posting.description)
              ? /legal right to work in the UK/i.test(posting.description)
                ? "Remote in the UK"
                : "Remote"
              : undefined,
            country: /legal right to work in the UK/i.test(posting.description) ? "GB" : undefined,
            remote: /\bRemote\b/.test(posting.description) ? "Remote" : undefined,
          },
          now,
        ),
      );
    }
    if (!items.length)
      throw new SourceReadError("incomplete", "Planet Patrol's vacancy section was not found.");
    return { items, kind: "inline-adverts", url: first.url };
  }
  return null;
}

function inlineDeadline(text: string, now: Date) {
  const match = text.match(
    /applications will close at midnight on (Sunday|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday) (\d{1,2})(?:st|nd|rd|th)? ([A-Za-z]+)\b/i,
  );
  if (!match) return null;
  const months = [
    "january",
    "february",
    "march",
    "april",
    "may",
    "june",
    "july",
    "august",
    "september",
    "october",
    "november",
    "december",
  ];
  const month = months.indexOf(match[3].toLowerCase());
  if (month < 0) return null;
  const iso = `${now.getUTCFullYear()}-${String(month + 1).padStart(2, "0")}-${match[2].padStart(2, "0")}`;
  const deadline = closingDate(iso);
  if (
    !deadline ||
    !deadline.startsWith(iso) ||
    new Intl.DateTimeFormat("en", { weekday: "long", timeZone: "UTC" })
      .format(new Date(deadline))
      .toLowerCase() !== match[1].toLowerCase()
  )
    return null;
  return deadline;
}
