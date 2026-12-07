import { publicUrl } from "./directory-url";
import { SourceReadError } from "./source-config";
import type { sourceCrawler } from "./source-crawl";

type Crawler = ReturnType<typeof sourceCrawler>;
export type RenderedSource = { html: string; url: string; more: boolean };
export type SourceRenderer = (
  url: string,
  crawler: Crawler,
  deadline: number,
  clicks?: number,
) => Promise<RenderedSource>;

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
  let mainError: unknown;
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
            !["document", "script", "stylesheet", "xhr", "fetch"].includes(type) ||
            /(?:google-analytics|googletagmanager|doubleclick|facebook|hotjar|clarity\.ms|segment\.|sentry)/i.test(
              request.url(),
            )
          ) {
            await request.abort();
            return;
          }
          const url = publicUrl(request.url());
          const method = request.method();
          const body = request.postData() || "";
          if (
            method !== "GET" &&
            !(
              method === "POST" &&
              /\/graphql\/?$/.test(url.pathname) &&
              body.length <= 100000 &&
              (() => {
                try {
                  const q = JSON.parse(body).query;
                  return (
                    typeof q === "string" &&
                    !/\b(?:mutation|subscription)\b/i.test(q) &&
                    /^\s*(?:query\b|\{)/.test(q)
                  );
                } catch {
                  return false;
                }
              })()
            )
          ) {
            await request.abort();
            return;
          }
          crawler.permitLinkedOrigin(url.toString());
          const response = await crawler.read(
            url.toString(),
            method === "POST" ? { method: "POST", body } : undefined,
          );
          await request.respond({
            status: 200,
            contentType: response.contentType,
            headers: { "access-control-allow-origin": "*" },
            body: Buffer.from(response.body),
          });
        } catch (error) {
          if (request.isNavigationRequest() && request.frame() === page.mainFrame()) mainError = error;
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
            element.innerText || element.getAttribute("aria-label") || element.getAttribute("value") || "";
          return (
            /^(?:(?:load|show|view|see) more(?: jobs| vacancies| results| opportunities)?|next(?: page)?|›|»|suivant|siguiente)$/i.test(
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
    return { html: await page.content(), url: page.url(), more: (await moreControl()) >= 0 };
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
