const fs = require('node:fs');
const { isAbsolute } = require('node:path');
const { authenticationError: fail } = require('../errors/applicationError');

// Each secret file holds one value; the size limit is the pattern's longest value plus a newline.
const SECRET_FORMATS = Object.freeze({
  channelSecret: Object.freeze({ pattern: /^[0-9a-f]{32}$/, maxBytes: 34 }),
  channelAccessToken: Object.freeze({ pattern: /^[A-Za-z0-9+/=._-]{20,1024}$/, maxBytes: 1026 }),
  loginChannelId: Object.freeze({ pattern: /^[0-9]{6,20}$/, maxBytes: 22 }),
  openAiKey: Object.freeze({ pattern: /^sk-[A-Za-z0-9_-]{20,256}$/, maxBytes: 261 }),
  logHashKey: Object.freeze({ pattern: /^[A-Za-z0-9_-]{43,128}$/, maxBytes: 130 })
});

// Reads one secret from an absolute path to a regular file. Every failure is AUTH_NOT_READY
// without a cause, so neither the path nor the content can reach an error body or a log.
function readSecretFile(filename, { maxBytes, pattern }) {
  if (typeof filename !== 'string' || !isAbsolute(filename)) throw fail('AUTH_NOT_READY');
  let value;
  let descriptor;
  try {
    // Checked before opening, so a FIFO or device is never opened.
    if (!fs.statSync(filename).isFile()) throw fail('AUTH_NOT_READY');
    descriptor = fs.openSync(filename, 'r');
    const stat = fs.fstatSync(descriptor);
    if (!stat.isFile() || stat.size > maxBytes) throw fail('AUTH_NOT_READY');
    const buffer = Buffer.alloc(maxBytes + 1);
    const length = fs.readSync(descriptor, buffer, 0, buffer.length, 0);
    if (length > maxBytes) throw fail('AUTH_NOT_READY');
    value = buffer.toString('utf8', 0, length).trim();
  } catch {
    throw fail('AUTH_NOT_READY');
  } finally {
    if (descriptor !== undefined) fs.closeSync(descriptor);
  }
  if (!pattern.test(value)) throw fail('AUTH_NOT_READY');
  return value;
}

// NETZERO_LIFF_APP_URL: https, no credentials, query or hash, written in canonical form, and a
// path ending in /liff/. Shared with config/federation.js.
function liffAppUrl(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw fail('AUTH_NOT_READY');
  }
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.href !== value ||
    !url.pathname.endsWith('/liff/')
  ) {
    throw fail('AUTH_NOT_READY');
  }
  return url.href;
}

module.exports = { SECRET_FORMATS, readSecretFile, liffAppUrl };
