import { describe, it, expect } from "vitest";
import { parseSourceFeed } from "../lib/directory-sources";
import { canonicalUrl, publicUrl, isPublicAddress } from "../lib/directory-url";
const now = new Date("2026-11-01T12:00:00Z");
describe("self-service feed parsing", () => {
  it("reads RSS fields and namespaces without a source-specific mapping", () => {
    const feed = parseSourceFeed(
      `<rss xmlns:job="urn:jobs"><channel><title>Nature careers</title><item><guid>123</guid><title>Ecologist &amp; Adviser</title><link>https://jobs.example.org/roles?id=123&amp;utm_source=rss&amp;utm_medium=feed</link><pubDate>Fri, 30 Oct 2026 12:00:00 GMT</pubDate><description><![CDATA[<p>Survey woodland.</p>]]></description><job:companyName>Nature Trust</job:companyName><job:location>Exeter, Devon</job:location><job:salary>£30000 pa pro rata</job:salary><job:employmentType>PART_TIME</job:employmentType></item></channel></rss>`,
      "https://jobs.example.org/rss",
      now,
    );
    expect(feed.name).toBe("Nature careers");
    expect(feed.items[0]).toMatchObject({
      feed_id: "123",
      title: "Ecologist & Adviser",
      organisation_name: "Nature Trust",
      location_text: "Exeter, Devon",
      salary_text: "£30,000 per year pro rata",
      hours_type: "Part time",
      workplace: "On-site",
      canonical_url: "https://jobs.example.org/roles?id=123",
      posted_at: "2026-10-30T12:00:00.000Z",
    });
  });
  it("reads Atom alternate links, XHTML content and stable IDs", () => {
    const feed = parseSourceFeed(
      `<feed xmlns="http://www.w3.org/2005/Atom"><title>Trust roles</title><entry><id>urn:job:77</id><title>Ranger</title><link rel="self" href="/atom/77"/><link rel="alternate" href="/jobs/77"/><published>2026-10-31T10:00:00Z</published><content type="xhtml"><div xmlns="http://www.w3.org/1999/xhtml"><p>Care for a nature reserve.</p></div></content></entry></feed>`,
      "https://trust.example.org/feed",
      now,
    );
    expect(feed.items[0]).toMatchObject({
      feed_id: "urn:job:77",
      source_url: "https://trust.example.org/jobs/77",
      feed_text: "Care for a nature reserve.",
      organisation_name: "Organisation not stated",
      posted_at: "2026-10-31T10:00:00.000Z",
    });
  });
  it("does not change content hashes just because an undated feed is fetched again", () => {
    const xml =
      "<rss><channel><title>Roles</title><item><title>Ranger</title><link>https://trust.example.org/77</link><description>Manage a reserve.</description></item></channel></rss>";
    expect(parseSourceFeed(xml, "https://trust.example.org/feed", now).items[0].feed_hash).toBe(
      parseSourceFeed(xml, "https://trust.example.org/feed", new Date("2026-11-02")).items[0].feed_hash,
    );
  });
  it("accepts a successful empty snapshot, but rejects HTML, malformed XML and declared entities", () => {
    expect(
      parseSourceFeed("<rss><channel><title>Jobs</title></channel></rss>", "https://jobs.example.org/rss")
        .items,
    ).toEqual([]);
    for (const input of [
      "<html>Unavailable</html>",
      "<rss>",
      '<!DOCTYPE rss [<!ENTITY bomb "hello">]><rss><channel><title>&bomb;</title></channel></rss>',
    ])
      expect(() => parseSourceFeed(input, "https://jobs.example.org/rss")).toThrow();
  });
});
describe("public feed URLs", () => {
  it.each([
    "https://127.0.0.1/feed",
    "http://2130706433/feed",
    "http://169.254.169.254/latest",
    "https://10.1.2.3/feed",
    "https://[::1]/feed",
    "https://[::ffff:127.0.0.1]/feed",
    "https://localhost/feed",
    "https://service.internal/feed",
    "file:///etc/passwd",
    "https://user:password@jobs.example.org/feed",
    "https://jobs.example.org:8080/feed",
  ])("rejects %s", (url) => expect(() => publicUrl(url)).toThrow());
  it("keeps meaningful URL parameters while removing all tracking aliases", () => {
    expect(
      canonicalUrl(
        "https://www.jobs.example.org/role/?id=123&utm_source=rss&utm_medium=feed&from_rss=true#apply",
      ),
    ).toBe("https://jobs.example.org/role?id=123");
    expect(canonicalUrl("https://jobs.example.org/role?id=124")).not.toBe(
      canonicalUrl("https://jobs.example.org/role?id=123"),
    );
  });
  it("distinguishes public addresses from internal DNS answers", () => {
    for (const value of [
      "10.0.0.1",
      "192.168.1.2",
      "172.20.1.2",
      "100.64.0.1",
      "fe80::1",
      "fc00::1",
      "2001::1",
    ])
      expect(isPublicAddress(value)).toBe(false);
    expect(isPublicAddress("8.8.8.8")).toBe(true);
    expect(isPublicAddress("192.0.77.33")).toBe(true);
    expect(isPublicAddress("192.0.78.24")).toBe(true);
    for (const address of ["192.0.0.1", "192.0.2.1", "192.88.99.1", "198.51.100.1", "203.0.113.1"])
      expect(isPublicAddress(address)).toBe(false);
    expect(isPublicAddress("2606:4700:4700::1111")).toBe(true);
  });
});
it("uses Atom xml:base and preserves multiple XHTML paragraphs", () => {
  const feed = parseSourceFeed(
    '<feed xmlns="http://www.w3.org/2005/Atom" xml:base="https://trust.example.org/careers/"><title>Roles</title><entry><id>urn:job:90</id><title>Ranger</title><link href="90"/><content type="xhtml"><div><p>Manage woodland.</p><p>Support volunteers.</p></div></content></entry></feed>',
    "https://trust.example.org/feeds/jobs.xml",
    now,
  );
  expect(feed.items[0]).toMatchObject({
    source_url: "https://trust.example.org/careers/90",
    feed_text: "Manage woodland. Support volunteers.",
  });
});
it("formats structured RSS pay attributes", () => {
  const feed = parseSourceFeed(
    '<rss><channel><title>Roles</title><item><title>Ranger</title><link>https://trust.example.org/jobs/90</link><salary currency="GBP" unitText="HOUR">12.50</salary></item></channel></rss>',
    "https://trust.example.org/rss",
    now,
  );
  expect(feed.items[0].salary_text).toBe("£12.50 per hour");
});

it("extracts salary from full RSS content before the AI pass", () => {
  const feed = parseSourceFeed(
    '<rss xmlns:content="http://purl.org/rss/1.0/modules/content/"><channel><item><title>Gardener</title><link>https://trust.example.org/jobs/91</link><description>Short excerpt.</description><content:encoded><![CDATA[<p>Maintain gardens.</p><p>Salary: $31–$33 per hour.</p>]]></content:encoded></item></channel></rss>',
    "https://trust.example.org/feed",
    now,
  );
  expect(feed.items[0]).toMatchObject({ salary_text: "$31 – $33 per hour", salary_min: 31 });
});

it("keeps international structured pay ahead of incidental amounts in descriptions", () => {
  const feed = parseSourceFeed(
    '<rss><channel><item><title>Ecologist</title><link>https://trust.example.org/jobs/92</link><salary currency="AUD" unit="YEAR">80000–95000</salary><description>Training budget $2000.</description></item></channel></rss>',
    "https://trust.example.org/feed",
    now,
  );
  expect(feed.items[0]).toMatchObject({ salary_text: "AUD 80,000 – AUD 95,000 per year", salary_min: 80000 });
});
