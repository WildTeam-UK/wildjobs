import "server-only";
import { fetchPublicResearchPage, fetchPublicSourceResource } from "./directory-http";
import { plainText } from "./directory-text";
import { boundedCareerSourceText } from "./career-guide-facts";

export async function readCareerResearchSource(url: string, allow: (url: URL) => boolean) {
  if (/\.pdf$/i.test(new URL(url).pathname)) {
    const source = await fetchPublicSourceResource(url, 8000, allow);
    if (!/application\/pdf/i.test(source.contentType) || source.body.subarray(0, 5).toString() !== "%PDF-")
      throw new Error("Source is not a PDF document");
    const { getDocumentProxy, extractText } = await import("unpdf");
    const pdf = await getDocumentProxy(new Uint8Array(source.body), { maxImageSize: 1048576 });
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      if (pdf.numPages > 10) throw new Error("Career source exceeds the ten-page PDF limit");
      const extracted = await Promise.race([
        extractText(pdf, { mergePages: true }),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error("Career PDF extraction timed out")), 10000);
        }),
      ]);
      if (extracted.text.trim().length < 400)
        throw new Error("Career PDF needs OCR or more substantive text");
      return { url: source.url, text: boundedCareerSourceText(extracted.text) };
    } finally {
      clearTimeout(timer);
      await pdf.loadingTask.destroy();
    }
  }
  const page = await fetchPublicResearchPage(url, 8000, allow);
  const text = boundedCareerSourceText(
    plainText(
      (page.text.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i)?.[1] ?? page.text).replace(
        /<(script|style|nav|footer|header|form)\b[^>]*>[\s\S]*?<\/\1>/gi,
        " ",
      ),
    ),
  );
  if (text.length < 400 || !/html|text\/plain/i.test(page.contentType))
    throw new Error("Insufficient careers source");
  return { url: page.url, text };
}
