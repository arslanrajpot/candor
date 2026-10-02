// Run: node --test tests/lib/cv-upload.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { MAX_CV_UPLOAD_BYTES, checkCvUpload } from "../../src/lib/cv-upload.mjs";

const bytes = (s) => new TextEncoder().encode(s);

test("real PDF, Word and text CVs are accepted", () => {
  assert.deepEqual(checkCvUpload("Me.PDF", bytes("%PDF-1.7 ...")), { ext: ".pdf" });
  assert.deepEqual(checkCvUpload("cv.docx", new Uint8Array([0x50, 0x4b, 0x03, 0x04, 1, 2])), { ext: ".docx" });
  assert.deepEqual(checkCvUpload("cv.md", bytes("# CV -- Ada\n")), { ext: ".md" });
  assert.deepEqual(checkCvUpload("cv.txt", bytes("Ada Lovelace")), { ext: ".txt" });
});

test("a file whose contents don't match its name is refused", () => {
  assert.ok("error" in checkCvUpload("cv.pdf", bytes("<html>not a pdf")));
  assert.ok("error" in checkCvUpload("cv.docx", bytes("%PDF-1.7")));
  assert.ok("error" in checkCvUpload("cv.txt", new Uint8Array([0x41, 0, 0x42])));
  assert.ok("error" in checkCvUpload("cv.txt", new Uint8Array([0xff, 0xfe, 0xfd])));
});

test("other formats, empty files and oversized files are refused", () => {
  assert.ok("error" in checkCvUpload("cv.exe", bytes("MZ")));
  assert.ok("error" in checkCvUpload("cv", bytes("%PDF-1.7")));
  assert.ok("error" in checkCvUpload("cv.pdf", new Uint8Array()));
  const big = new Uint8Array(MAX_CV_UPLOAD_BYTES + 1);
  big.set(bytes("%PDF-"));
  assert.match(checkCvUpload("cv.pdf", big).error, /under 10 MB/);
});
