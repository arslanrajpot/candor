// The PDF renderer reads HTML built partly from job postings, so it must not
// be able to pull arbitrary local files into a PDF.
// Run: node --test tests/generate-pdf-render-sandbox.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isAllowedRenderUrl, stripEmbeddedDocuments } from '../generate-pdf.mjs';

test('embedded documents are removed before rendering', () => {
  const html = '<p>CV</p><iframe src="file:///proc/self/environ"></iframe><object data="x"></object><embed src="y"><frame src="z"><p>end</p>';
  assert.equal(stripEmbeddedDocuments(html), '<p>CV</p><p>end</p>');
  assert.equal(stripEmbeddedDocuments('<IFRAME SRC=x />ok'), 'ok');
  assert.equal(stripEmbeddedDocuments('<p>no frames</p>'), '<p>no frames</p>');
});

test('only files in the allowed folders load; the network and /proc never do', () => {
  const base = mkdtempSync(join(tmpdir(), 'render-sandbox-'));
  const workspace = join(base, 'workspace');
  const other = join(base, 'other-account');
  mkdirSync(workspace, { recursive: true });
  mkdirSync(other, { recursive: true });
  writeFileSync(join(workspace, 'photo.png'), 'x');
  writeFileSync(join(other, 'cv.md'), 'secret');
  // Windows runners can't create symlinks without extra rights.
  const canLink = process.platform !== 'win32';
  if (canLink) symlinkSync(join(other, 'cv.md'), join(workspace, 'link.md'));
  const roots = [workspace];
  assert.equal(isAllowedRenderUrl(pathToFileURL(join(workspace, 'photo.png')).href, roots), true);
  assert.equal(isAllowedRenderUrl('data:image/png;base64,AAAA', roots), true);
  assert.equal(isAllowedRenderUrl(pathToFileURL(join(other, 'cv.md')).href, roots), false, "another account's files");
  if (canLink) assert.equal(isAllowedRenderUrl(pathToFileURL(join(workspace, 'link.md')).href, roots), false, 'a symlink pointing out');
  assert.equal(isAllowedRenderUrl(pathToFileURL(process.platform === 'win32' ? 'C:\\Windows\\win.ini' : '/proc/self/environ').href, roots), false);
  assert.equal(isAllowedRenderUrl(pathToFileURL(process.platform === 'win32' ? 'C:\\Windows\\System32' : '/etc/passwd').href, roots), false);
  assert.equal(isAllowedRenderUrl('https://attacker.example/beacon.png', roots), false);
});
