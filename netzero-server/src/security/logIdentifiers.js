const { createHmac } = require('node:crypto');

function hashLineId(key, lineUserId) {
  return createHmac('sha256', key).update(lineUserId).digest('hex').slice(0, 16);
}
module.exports = { hashLineId };
