import { publicUrl } from "./directory-url";
import { SourceReadError } from "./source-config";
import type { sourceCrawler } from "./source-crawl";
import type { PublicSourceRequest } from "./directory-http";

type Crawler = ReturnType<typeof sourceCrawler>;
export type RenderedSource = { html: string; url: string; more: boolean; resourceErrors?: string[] };
export type SourceRenderer = (
  url: string,
  crawler: Crawler,
  deadline: number,
  clicks?: number,
) => Promise<RenderedSource>;

export function browserReadRequest(
  method: string,
  url: URL,
  body: string,
  headers: Record<string, string>,
): PublicSourceRequest | null {
  const publicHeaders = Object.fromEntries(
    Object.entries(headers).filter(
      ([name, value]) =>
        /^(?:cookie|origin|referer|accept|access-control-request-method|access-control-request-headers|x-requested-with|requestverificationtoken|x-xsrf-token|x-csrf-token)$/i.test(
          name,
        ) && value.length <= 12000,
    ),
  );
  if (method === "GET") return { method: "GET", browser: true, publicHeaders };
  if (method === "OPTIONS")
    return /^(?:GET|POST)$/i.test(headers["access-control-request-method"] || "") &&
      !/authorization/i.test(headers["access-control-request-headers"] || "")
      ? { method: "OPTIONS", browser: true, publicHeaders }
      : null;
  if (method !== "POST" || body.length > 100000) return null;
  const type = (headers["content-type"] || "application/json").split(";")[0];
  if (type !== "application/json" && type !== "application/x-www-form-urlencoded") return null;
  if (/\/graphql\/?$/.test(url.pathname)) {
    try {
      const query = JSON.parse(body).query;
      if (
        typeof query !== "string" ||
        /\b(?:mutation|subscription)\b/i.test(query) ||
        !/^\s*(?:query\b|\{)/.test(query)
      )
        return null;
    } catch {
      return null;
    }
  } else {
    if (
      !/(?:search|find|list|get)/i.test(url.pathname) ||
      (!/search/i.test(url.pathname) &&
        !/job|vacan|position|requisition|career/i.test(url.pathname + " " + body)) ||
      /candidate|applicant|application|account|auth|login|register|apply|create|delete|update|save|submit|upload|payment|checkout/i.test(
        url.pathname,
      ) ||
      /\b(?:mutation|password|creditcard|cvupload|delete|saveapplication)\b/i.test(body)
    )
      return null;
  }
  return { method: "POST", body, contentType: type, browser: true, publicHeaders };
}

// Public pages run in an empty, short-lived context. Every HTTP response is
// supplied by the existing DNS-pinned crawler; Chromium never accesses the
// network directly, including WebSockets, workers and loopback destinations.
const renderPage: SourceRenderer = async (value, crawler, deadline, clicks = 0) => {
  if (process.platform !== "linux")
    throw new SourceReadError("incomplete", "Rendered recruitment checks run in the deployed Linux worker.");
  const [{ default: chromium }, { default: puppeteer }] = await Promise.all([
    import("@sparticuz/chromium"),
    import("puppeteer-core"),
  ]);
  const browser = await puppeteer.launch({
    args: [
      ...chromium.args.filter(
        (arg) =>
          !arg.startsWith("--proxy-") &&
          ![
            "--disable-web-security",
            "--allow-running-insecure-content",
            "--disable-site-isolation-trials",
          ].includes(arg) &&
          !arg.startsWith("--disable-features="),
      ),
      "--proxy-server=http://127.0.0.1:9",
      "--proxy-bypass-list=<-loopback>",
      "--disable-quic",
      "--disable-background-networking",
      "--disable-extensions",
      "--force-webrtc-ip-handling-policy=disable_non_proxied_udp",
    ],
    executablePath: await chromium.executablePath(),
    headless: "shell",
    env: Object.fromEntries(
      Object.entries(process.env).filter(
        ([key, value]) =>
          value !== undefined && /^(?:PATH|LD_LIBRARY_PATH|FONTCONFIG_PATH|TMPDIR|LANG)$/.test(key),
      ),
    ) as Record<string, string>,
  });
  const stop = setTimeout(
    () => {
      void browser.close();
    },
    Math.max(1000, Math.min(40000, deadline - Date.now())),
  );
  let requests = 0;
  let bytes = 0;
  let mainError: unknown;
  const resourceErrors: string[] = [];
  try {
    const context = await browser.createBrowserContext();
    const page = await context.newPage();
    await page.setUserAgent({ userAgent: "WildJobs/1.0 (WildTeam job directory)" });
    await page.setBypassServiceWorker(true);
    await page.setRequestInterception(true);
    page.on("request", (request) => {
      void (async () => {
        try {
          const type = request.resourceType();
          if (
            ++requests > 90 ||
            Date.now() >= deadline ||
            (!["document", "script", "stylesheet", "xhr", "fetch"].includes(type) &&
              request.method() !== "OPTIONS") ||
            /(?:google-analytics|googletagmanager|doubleclick|facebook|hotjar|clarity\.ms|segment\.|sentry)/i.test(
              request.url(),
            )
          ) {
            await request.abort();
            return;
          }
          const url = publicUrl(request.url());
          const readRequest = browserReadRequest(
            request.method(),
            url,
            request.postData() || "",
            request.headers(),
          );
          if (!readRequest) {
            if (resourceErrors.length < 5) {
              resourceErrors.push(
                `${url.hostname}${url.pathname}: ${request.method()} is outside the public read-only job-search policy.`.slice(
                  0,
                  300,
                ),
              );
            }
            await request.abort();
            return;
          }
          crawler.permitLinkedOrigin(url.toString());
          const response = await crawler.read(url.toString(), readRequest);
          bytes += response.body.byteLength;
          if (bytes > 80_000_000)
            throw new SourceReadError("incomplete", "The rendered page exceeded its byte budget.");
          await request.respond({
            status: response.status || 200,
            contentType: response.contentType,
            headers: response.headers || {},
            body: Buffer.from(response.body),
          });
        } catch (error) {
          if (request.isNavigationRequest() && request.frame() === page.mainFrame()) mainError = error;
          if (resourceErrors.length < 5) {
            const url = new URL(request.url());
            resourceErrors.push(
              `${url.hostname}${url.pathname}: ${error instanceof Error ? error.message : "Resource unavailable"}`.slice(
                0,
                300,
              ),
            );
          }
          if (!request.isInterceptResolutionHandled()) await request.abort().catch(() => undefined);
        }
      })();
    });
    await page.goto(publicUrl(value).toString(), {
      waitUntil: "domcontentloaded",
      timeout: Math.max(1000, Math.min(25000, deadline - Date.now())),
    });
    const settle = async () => {
      await page
        .waitForNetworkIdle({ idleTime: 700, timeout: Math.max(1000, Math.min(6000, deadline - Date.now())) })
        .catch(() => undefined);
    };
    const moreControl = async () =>
      page.evaluate(() => {
        const controls = [
          ...document.querySelectorAll<HTMLElement>('button,[role="button"],input[type="button"]'),
        ];
        return controls.findIndex((element) => {
          const label =
            element.innerText.trim() ||
            element.getAttribute("aria-label") ||
            element.getAttribute("value") ||
            "";
          return (
            /^(?:(?:load|show|view|see) more(?: jobs| vacancies| results| opportunities)?|(?:go to )?next(?: page)?|›|»|suivant|siguiente)$/i.test(
              label.trim(),
            ) &&
            !element.hasAttribute("disabled") &&
            element.getAttribute("aria-disabled") !== "true" &&
            !element.closest("form") &&
            element.getBoundingClientRect().width > 0
          );
        });
      });
    await settle();
    // Hydration can finish after the first network-idle timeout. Wait briefly
    // for an actual visible search control rather than clicking an empty shell.
    await page
      .waitForFunction(
        () =>
          [
            ...document.querySelectorAll<HTMLElement>(
              'button,[role="button"],input[type="button"],input[type="submit"]',
            ),
          ].some(
            (element) =>
              /^(?:search(?: jobs| vacancies| opportunities)?|find jobs|view(?: all)? jobs|show all(?: jobs| vacancies))$/i.test(
                (
                  element.innerText?.trim() ||
                  element.getAttribute("aria-label") ||
                  element.getAttribute("value") ||
                  ""
                ).trim(),
              ) && element.getBoundingClientRect().width > 0,
          ),
        { timeout: Math.max(1000, Math.min(7000, deadline - Date.now())) },
      )
      .catch(() => undefined);
    // Some public portals do not list anything until the empty job-search form
    // is submitted. Only explicit vacancy-search controls are activated; the
    // transport independently rejects application/account/payment operations.
    await page.evaluate(() => {
      const controls = [
        ...document.querySelectorAll<HTMLElement>(
          'button,[role="button"],input[type="button"],input[type="submit"]',
        ),
      ];
      const search = controls.find((element) => {
        const label = (
          element.innerText.trim() ||
          element.getAttribute("aria-label") ||
          element.getAttribute("value") ||
          ""
        ).trim();
        let parent: HTMLElement | null = element;
        let context = "";
        for (let level = 0; parent && level < 5; level++, parent = parent.parentElement) {
          context += " " + (parent.textContent || "").slice(0, 1500);
          if (/jobs?|vacancies|careers|opportunities|requisition/i.test(context)) break;
        }
        return (
          /^(?:search(?: jobs| vacancies| opportunities)?|find jobs|view(?: all)? jobs|show all(?: jobs| vacancies))$/i.test(
            label,
          ) &&
          /jobs?|vacancies|careers|opportunities|requisition/i.test(label + " " + context) &&
          !element.hasAttribute("disabled") &&
          element.getBoundingClientRect().width > 0
        );
      });
      search?.click();
    });
    await settle();
    for (let index = 0; index < clicks; index++) {
      const control = await moreControl();
      if (control < 0)
        throw new SourceReadError("incomplete", "The recruitment pagination changed during discovery.");
      await page.evaluate((index) => {
        const element = document.querySelectorAll<HTMLElement>('button,[role="button"],input[type="button"]')[
          index
        ];
        element.click();
      }, control);
      await settle();
    }
    if (mainError) throw mainError;
    return { html: await page.content(), url: page.url(), more: (await moreControl()) >= 0, resourceErrors };
  } finally {
    clearTimeout(stop);
    await browser.close();
  }
};

// Fluid Compute may share a process across requests. This is only an ephemeral
// resource semaphore, not progress storage: checkpoints remain in Postgres.
let rendererTail: Promise<void> = Promise.resolve();
export const renderRecruitmentPage: SourceRenderer = async (...args) => {
  const previous = rendererTail;
  let release!: () => void;
  rendererTail = new Promise<void>((resolve) => {
    release = resolve;
  });
  await previous;
  try {
    if (Date.now() >= args[2] - 5000)
      throw new SourceReadError("incomplete", "The browser slot will retry in the next source batch.");
    return await renderPage(...args);
  } finally {
    release();
  }
};
