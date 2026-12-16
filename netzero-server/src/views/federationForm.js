const { randomBytes } = require('node:crypto');
const { hostedSubmitScript } = require('./hostedSubmit');

const escape = (value) =>
  String(value ?? '').replace(
    /[&<>"']/g,
    (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]
  );

function showForm(res, path, result) {
  const { mode, identity } = result;
  const title = {
    login: 'Sign in to NetZero',
    register: 'Create a NetZero account',
    enroll: 'Set up your NetZero account',
    link: 'Link your existing NetZero account'
  }[mode];
  const action = escape(path + (identity ? 'sso/asem/' : 'local-handoff/') + mode);
  const nonce = randomBytes(16).toString('base64');
  const names = mode === 'register' || mode === 'enroll';
  const email = identity
    ? `<p>${escape(identity.email)}</p>`
    : '<label>Email <input type="email" name="email" autocomplete="username" required></label>';
  res.set(
    'Content-Security-Policy',
    `default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'`
  );
  return res.type('html')
    .send(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
    <title>${title}</title><style nonce="${nonce}">main{max-width:28rem;margin:4rem auto;padding:1rem;font:1rem system-ui}label,input,button{display:block;margin:.5rem 0}input:not([type=hidden]):not([type=checkbox]){width:100%;box-sizing:border-box;font:inherit;padding:.45rem}button{font:inherit}h1{margin-top:0}</style>
    <main><h1>${title}</h1><p id="form-notice" role="alert" hidden></p>
    ${result.invalidCredentials ? '<p role="alert">Check your account details and try again.</p>' : ''}
    <form action="${action}" method="post">
    <input type="hidden" name="interactionId" value="${escape(result.interactionId)}">
    <input type="hidden" name="csrf" value="${escape(result.csrf)}">
    <input type="hidden" name="inputRevision" value="${escape(result.inputRevision)}">${email}
    ${
      names
        ? `<label>First name <input name="firstName" value="${escape(identity?.firstName)}" autocomplete="given-name" required></label>
      <label>Last name <input name="lastName" value="${escape(identity?.lastName)}" autocomplete="family-name" required></label>`
        : ''
    }
    <label>NetZero password
      <input name="password" type="password" autocomplete="${names ? 'new-password' : 'current-password'}" required></label>
    ${mode === 'link' ? '<label><input type="checkbox" name="confirm" value="yes" required>Link this ASEM sign-in to my NetZero account</label>' : ''}
    <button type="submit">Continue</button></form>
    ${
      identity
        ? `<form action="${escape(path + 'sso/asem/revise')}" method="post">
      <input type="hidden" name="interactionId" value="${escape(result.interactionId)}">
      <input type="hidden" name="csrf" value="${escape(result.csrf)}">
      <input type="hidden" name="inputRevision" value="${escape(result.inputRevision)}">
      <button type="submit">Start this step again</button></form>`
        : ''
    }
    </main><script nonce="${nonce}">${hostedSubmitScript}</script></html>`);
}

module.exports = { showForm };
