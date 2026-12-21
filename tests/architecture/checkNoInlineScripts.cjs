#!/usr/bin/env node
// Fails when a built page has a <script> without a non-empty src (design 7.4): the LIFF policy's
// script-src has no 'unsafe-inline', so an inline script would be blocked. CRA inlines its
// runtime chunk unless the build runs with INLINE_RUNTIME_CHUNK=false.
// Usage: node tests/architecture/checkNoInlineScripts.cjs <built index.html>...
const { readFileSync } = require('node:fs');

const SRC = /(?:^|\s)src\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/i;

function inlineScripts(html) {
  const found = [];
  for (const match of html.matchAll(/<script\b([^>]*)>/gi)) {
    const src = match[1].match(SRC);
    if (!src || !(src[1] || src[2] || src[3] || '').trim()) found.push(match[0]);
  }
  return found;
}

if (require.main === module) {
  const files = process.argv.slice(2);
  if (files.length === 0) {
    console.error('Usage: node tests/architecture/checkNoInlineScripts.cjs <index.html>...');
    process.exit(2);
  }
  let failed = false;
  for (const file of files) {
    for (const tag of inlineScripts(readFileSync(file, 'utf8'))) {
      failed = true;
      console.error(`${file}: inline script without src: ${tag.slice(0, 120)}`);
    }
  }
  if (!failed) console.log(`No inline scripts in ${files.join(', ')}`);
  process.exit(failed ? 1 : 0);
}

module.exports = { inlineScripts };
