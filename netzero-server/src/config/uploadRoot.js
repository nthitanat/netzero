const path = require('node:path');
const config = require('./env');

// Read config.upload.dir on every call: tests and operators change it after load.
function getUploadRoot() {
  return path.isAbsolute(config.upload.dir)
    ? config.upload.dir
    : path.resolve(__dirname, '../../', config.upload.dir);
}

// Uploads wait here, inside the root so the final commit stays on one volume.
function getStagingRoot() {
  return path.join(getUploadRoot(), 'staging');
}

module.exports = { getUploadRoot, getStagingRoot };
