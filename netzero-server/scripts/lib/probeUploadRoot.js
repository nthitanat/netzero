// The upload root check the one-time Glocal imports run before they write anything, and in a dry
// run too (communities M4, courses M4).
const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const { getStagingRoot, getUploadRoot } = require('../../src/config/uploadRoot');

const PROBE_HINTS = Object.freeze({
  EACCES: 'run the import as the API user, or give that user write access to these folders',
  EPERM: 'run the import as the API user, or give that user write access to these folders',
  EXDEV: 'the staging folder and the image folders must be on the same file system (hard links)',
  ENOSPC: 'the upload file system is full',
  EROFS: 'the upload root is mounted read-only'
});
const FOLDER = /^[a-z][a-z0-9_-]*$/;

// The image store stages each file under getStagingRoot() and commits it with a hard link into
// the upload root. This does the same with an empty file, then removes both names (only the two
// this call created), so a run that cannot write, link or has no space stops before it writes
// anything. It may create the empty staging folder and the empty `folder`; it changes nothing that
// exists.
async function probeUploadRoot({ folder = 'communities' } = {}) {
  if (!FOLDER.test(folder)) throw new Error('Invalid upload folder for the probe');
  const staging = getStagingRoot();
  const target = path.join(getUploadRoot(), folder);
  const name = `import_probe_${process.pid}_${crypto.randomUUID()}`;
  const staged = path.join(staging, name);
  const linked = path.join(target, name);
  const created = { staged: false, linked: false };
  let step = `create ${staging}`;
  try {
    await fs.mkdir(staging, { recursive: true });
    step = `create ${target}`;
    await fs.mkdir(target, { recursive: true });
    step = `write a file in ${staging}`;
    await fs.writeFile(staged, 'probe', { flag: 'wx' });
    created.staged = true;
    step = `hard-link it into ${target}`;
    await fs.link(staged, linked);
    created.linked = true;
    step = 'remove the probe files';
    await fs.unlink(linked);
    created.linked = false;
    await fs.unlink(staged);
    created.staged = false;
  } catch (error) {
    if (created.linked) await fs.unlink(linked).catch(() => {});
    if (created.staged) await fs.unlink(staged).catch(() => {});
    const code = error.code ?? 'ERROR';
    const hint = PROBE_HINTS[code] ? `: ${PROBE_HINTS[code]}` : '';
    throw new Error(
      `The upload root check failed (${code}) when trying to ${step}${hint}. Nothing was written. ` +
        `(${error.message})`
    );
  }
}

module.exports = { PROBE_HINTS, probeUploadRoot };
