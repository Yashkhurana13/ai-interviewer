import { AccessError } from "@/server/core/errors";

export const MAX_RESUME_BYTES = 10 * 1024 * 1024;
export async function extractResume(bytes: Uint8Array): Promise<string> {
  if (bytes.byteLength > MAX_RESUME_BYTES) throw new AccessError("ACCESS_DENIED", "Choose a PDF that is 10 MB or smaller.", 400);
  const invalid = () => new AccessError("ACCESS_DENIED", "This is not a valid PDF. Export your resume as a new PDF and try again.", 400);
  if (Buffer.from(bytes.subarray(0, 5)).toString() !== "%PDF-" || !Buffer.from(bytes.subarray(-1024)).includes(Buffer.from("%%EOF"))) throw invalid();
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const task = getDocument({ data: Uint8Array.from(bytes), isEvalSupported: false, disableFontFace: true, useWorkerFetch: false, stopAtErrors: true, verbosity: 0 });
  try {
    const pdf = await task.promise;
    const { info } = await pdf.getMetadata();
    if ((info as { EncryptFilterName?: string }).EncryptFilterName) throw new AccessError("ACCESS_DENIED", "Remove the PDF password or encryption, then upload it again.", 400);
    const pages: string[] = [];
    for (let page = 1; page <= pdf.numPages; page++) {
      const documentPage = await pdf.getPage(page), content = await documentPage.getTextContent();
      pages.push(content.items.map(item => "str" in item ? item.str + (item.hasEOL ? "\n" : " ") : "").join(""));
      documentPage.cleanup();
    }
    const text = pages.join("\n").replace(/\u0000/g, "").trim();
    if (!text) throw new AccessError("ACCESS_DENIED", "This PDF has no selectable text. Export a text PDF from your resume document and try again.", 400);
    return text;
  } catch (error) {
    if (error instanceof AccessError) throw error;
    if (error instanceof Error && error.name === "PasswordException") throw new AccessError("ACCESS_DENIED", "Remove the PDF password or encryption, then upload it again.", 400);
    throw invalid();
  } finally { await task.destroy(); }
}
