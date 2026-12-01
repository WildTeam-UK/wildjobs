import { beforeEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ resource: vi.fn(), html: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("../lib/directory-http", () => ({
  fetchPublicSourceResource: mocks.resource,
  fetchPublicResearchPage: mocks.html,
}));
import { readCareerResearchSource } from "../lib/career-guide-sources";
function pdf() {
  const line = "Programme managers coordinate related projects and develop stakeholder relationships.";
  const stream = `BT /F1 12 Tf 40 750 Td ${Array.from({ length: 8 }, (_, i) => `${i ? "0 -18 Td " : ""}(${line}) Tj`).join("\n")} ET`;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`,
  ];
  let body = "%PDF-1.4\n";
  const offsets: number[] = [];
  for (const object of objects) {
    offsets.push(Buffer.byteLength(body));
    body += `${offsets.length} 0 obj\n${object}\nendobj\n`;
  }
  const xref = Buffer.byteLength(body);
  body += `xref\n0 6\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return Buffer.from(body);
}
beforeEach(() => vi.resetAllMocks());
it("extracts bounded text from an actual occupational PDF using the existing validated transport", async () => {
  const url = "https://www.apm.org.uk/role.pdf",
    allow = () => true;
  mocks.resource.mockResolvedValue({ url, contentType: "application/pdf", body: pdf() });
  const page = await readCareerResearchSource(url, allow);
  expect(page.text).toContain("Programme managers coordinate related projects");
  expect(page.text.length).toBeLessThanOrEqual(14000);
  expect(mocks.resource).toHaveBeenCalledWith(url, 8000, allow);
  expect(mocks.html).not.toHaveBeenCalled();
});
it("does not parse HTML or malformed content disguised as an occupational PDF", async () => {
  mocks.resource.mockResolvedValue({
    url: "https://www.apm.org.uk/role.pdf",
    contentType: "text/html",
    body: Buffer.from("<html>Not a PDF</html>"),
  });
  await expect(readCareerResearchSource("https://www.apm.org.uk/role.pdf", () => true)).rejects.toThrow(
    "not a PDF",
  );
});
