// An automatic LINE account has no real email: it gets a random address on this reserved domain,
// which can never receive mail (design 6.4).
const LINE_EMAIL_DOMAIN = 'line-users.invalid';

const isPlaceholderEmail = (email) =>
  typeof email === 'string' && email.toLowerCase().endsWith(`@${LINE_EMAIL_DOMAIN}`);

module.exports = { LINE_EMAIL_DOMAIN, isPlaceholderEmail };
