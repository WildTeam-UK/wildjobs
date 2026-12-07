import { isIP } from "node:net";

export function isPublicAddress(address: string): boolean {
  const value = address.toLowerCase().replace(/^\[|\]$/g, "");
  if (isIP(value) === 4) {
    const [a, b, c] = value.split(".").map(Number);
    return !(
      a === 0 ||
      a === 10 ||
      a === 127 ||
      a >= 224 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      // The protocol/documentation ranges are /24, not all of 192.0.0.0/16.
      // Public CDN ranges such as 192.0.77.0/24 must remain reachable.
      (a === 192 && (b === 168 || (b === 0 && (c === 0 || c === 2)) || (b === 88 && c === 99))) ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) ||
      (a === 203 && b === 0 && c === 113)
    );
  }
  // Only global unicast, excluding mapped/transition and IETF special-use space.
  if (isIP(value) === 6) {
    const [first, second = "0"] = value.split(":");
    return (
      /^[23][0-9a-f]{0,3}$/.test(first) &&
      first !== "2002" &&
      !(first === "2001" && (Number.parseInt(second || "0", 16) < 0x200 || second === "db8")) &&
      !value.startsWith("3fff:")
    );
  }
  return false;
}
export function publicUrl(value: string, base?: string) {
  const url = new URL(value, base);
  const host = url.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (
    !["https:", "http:"].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.toString().length > 2048 ||
    (url.port && !["80", "443"].includes(url.port)) ||
    host === "localhost" ||
    /\.(?:localhost|local|internal|test|invalid)$/.test(host) ||
    (!isIP(host) && !host.includes(".")) ||
    (isIP(host) && !isPublicAddress(host))
  )
    throw new Error("Use a public HTTP or HTTPS feed URL.");
  url.hash = "";
  return url;
}
// Network URLs remain fragment-free. Only this publisher's documented numeric
// hash route is retained for application links and duplicate identity.
export function applicationUrl(value: string, base?: string) {
  const url = publicUrl(value, base),
    original = new URL(value, base);
  if (url.hostname.endsWith(".livevacancies.co.uk") && /^#\/job\/details\/\d+$/.test(original.hash))
    url.hash = original.hash;
  return url;
}
export function canonicalUrl(value: string, base?: string) {
  const url = applicationUrl(value, base);
  const trackingKeys = [...url.searchParams.keys()].filter((key) =>
    /^utm_|^(?:from_rss|fbclid|gclid|mc_cid|mc_eid)$/i.test(key),
  );
  for (const key of trackingKeys) url.searchParams.delete(key);
  if (
    /(?:^|\.)jobtrain\.co\.uk$/i.test(url.hostname) &&
    /\/Job\/JobDetail$/i.test(url.pathname) &&
    url.searchParams.get("Source") === "JobtrainGoogle"
  )
    url.searchParams.delete("Source");
  url.searchParams.sort();
  url.hostname = url.hostname.replace(/^www\./, "");
  url.pathname = url.pathname.replace(/\/+$/, "") || "/";
  return url.toString();
}
