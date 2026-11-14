const hostedSubmitScript = `
  const notice = document.getElementById('form-notice');
  const show = message => { notice.hidden = false; notice.textContent = message; };
  for (const form of document.forms) {
    form.addEventListener('submit', async event => {
      event.preventDefault();
      const target = new URL(form.action);
      if (target.origin !== location.origin) return;
      const buttons = [...form.querySelectorAll('button[type=submit]')];
      if (buttons.some(button => button.disabled)) return;
      for (const button of buttons) button.disabled = true;
      notice.hidden = true;
      try {
        const reply = await fetch(target.href, {
          method: 'POST', mode: 'cors', credentials: 'same-origin', cache: 'no-store',
          referrerPolicy: 'no-referrer', redirect: 'error',
          headers: { Accept: 'application/json' }, body: new URLSearchParams(new FormData(form))
        });
        const result = await reply.json();
        if (reply.ok && typeof result.location === 'string') {
          const next = new URL(result.location, location.origin);
          if (next.protocol !== 'https:' || next.username || next.password) throw new Error();
          location.assign(next.href);
        } else if (reply.status === 202) {
          show('Sign-in is still processing. Wait a moment and try again.');
        } else if (reply.ok && result.data?.signedOut) {
          show('Browser sign-in ended. Start sign-in again to continue.');
        } else {
          show('Could not complete sign-in. Check your details or start again.');
        }
      } catch {
        show('Could not complete sign-in. Check your connection and try again.');
      } finally {
        for (const button of buttons) button.disabled = false;
      }
    });
  }
`;
module.exports = { hostedSubmitScript };
