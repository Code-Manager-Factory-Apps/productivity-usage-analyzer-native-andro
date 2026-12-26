import { reportPlainText, type ReportExportData } from "./reportExporter";

const ascii = (text: string) => text.normalize("NFKD").replace(/[^\x20-\x7e]/g, "?");
const pdfLiteral = (text: string) => ascii(text).replace(/([\\()])/g, "\\$1");

function wrap(text: string, width = 88): string[] {
  const words = ascii(text).split(/\s+/);
  const lines: string[] = [];
  let line = "";
  for (const word of words) {
    if (!word) continue;
    if (line && `${line} ${word}`.length > width) { lines.push(line); line = word; }
    else line = line ? `${line} ${word}` : word;
  }
  if (line) lines.push(line);
  return lines;
}

/** Create a dependency-free, valid PDF 1.4 document as binary bytes. */
export function generateReportPdf(data: ReportExportData): Uint8Array {
  const textLines = reportPlainText(data).flatMap((line) => wrap(line));
  const pageLines: string[][] = [];
  for (let i = 0; i < textLines.length; i += 48) pageLines.push(textLines.slice(i, i + 48));
  if (!pageLines.length) pageLines.push(["CadenceLens report"]);

  const objects: string[] = [];
  const pageObjectIds: number[] = [];
  const fontId = 3;
  objects[0] = "<< /Type /Catalog /Pages 2 0 R >>";
  for (let i = 0; i < pageLines.length; i++) pageObjectIds.push(4 + i * 2);
  objects[1] = `<< /Type /Pages /Kids [${pageObjectIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pageLines.length} >>`;
  objects[2] = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>";

  pageLines.forEach((lines, index) => {
    const pageId = pageObjectIds[index];
    const contentId = pageId + 1;
    const stream = ["BT", "/F1 10 Tf", "50 790 Td", "14 TL", ...lines.flatMap((line, lineIndex) => [lineIndex ? "T*" : "", `(${pdfLiteral(line)}) Tj`]).filter(Boolean), "ET"].join("\n");
    objects[pageId - 1] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 842] /Resources << /Font << /F1 ${fontId} 0 R >> >> /Contents ${contentId} 0 R >>`;
    objects[contentId - 1] = `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`;
  });

  let pdf = "%PDF-1.4\n%\xE2\xE3\xCF\xD3\n";
  const offsets = [0];
  objects.forEach((object, index) => {
    offsets.push(pdf.length);
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
  });
  const xrefOffset = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i < offsets.length; i++) pdf += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`;
  return Uint8Array.from(Array.from(pdf, (char) => char.charCodeAt(0) & 0xff));
}
