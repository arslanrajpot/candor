// Checks on an uploaded CV before it is written to disk and handed to the
// parser: a size cap (the whole upload is held in memory on a 512 MB host) and
// an allow-list of formats, confirmed by the file's first bytes rather than the
// name the browser sent.

export const MAX_CV_UPLOAD_BYTES = 10 * 1024 * 1024;
/** Multipart framing around the file; a request bigger than this can't hold a valid CV. */
export const MAX_CV_REQUEST_BYTES = MAX_CV_UPLOAD_BYTES + 64 * 1024;

const PDF = [0x25, 0x50, 0x44, 0x46, 0x2d]; // %PDF-
const ZIP = [0x50, 0x4b, 0x03, 0x04]; // PK.. (a .docx is a zip)

const startsWith = (bytes, sig) => sig.every((b, i) => bytes[i] === b);

/**
 * @param {string} name the uploaded file's name
 * @param {Uint8Array} bytes its contents
 * @returns {{ ext: string } | { error: string }}
 */
export function checkCvUpload(name, bytes) {
  if (!bytes || bytes.length === 0) return { error: "The file is empty." };
  if (bytes.length > MAX_CV_UPLOAD_BYTES) return { error: "That file is too large. Upload a CV under 10 MB." };
  const ext = (String(name ?? "").match(/\.[a-z0-9]+$/i)?.[0] ?? "").toLowerCase();
  const unsupported = { error: "Upload your CV as a PDF, Word (.docx), .txt or .md file." };
  if (ext === ".pdf") return startsWith(bytes, PDF) ? { ext } : unsupported;
  if (ext === ".docx") return startsWith(bytes, ZIP) ? { ext } : unsupported;
  if (ext === ".txt" || ext === ".md" || ext === ".markdown") {
    if (bytes.includes(0)) return unsupported; // binary content behind a text name
    try {
      new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch {
      return unsupported;
    }
    return { ext };
  }
  return unsupported;
}
