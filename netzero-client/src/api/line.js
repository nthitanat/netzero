import { LINE } from './endpoints';

// LINE API calls. `http` is the axios instance that carries the right session: the LIFF
// session instance in LINE pages, the website instance on the website.
export function createLineApi(http) {
  const data = async request => (await request).data.data;
  return {
    session: idToken => data(http.post(LINE.SESSION, { idToken })),
    account: (idToken, contact) => data(http.post(LINE.ACCOUNT, contact ? { idToken, contact } : { idToken })),
    link: idToken => data(http.post(LINE.LINK, { idToken, confirm: true })),
    undo: (idToken, undoId) => data(http.post(LINE.LINK_UNDO, undoId ? { idToken, undoId } : { idToken })),
    status: () => data(http.get(LINE.LINK)),
    unlink: password => data(http.post(LINE.UNLINK, { password })),
    checkTicket: (ticketId, idToken) => data(http.post(LINE.ORDER_TICKET_CHECK, { ticketId, idToken })),
    // Without `contactLineId` the server keeps the saved LINE ID.
    saveContact: ({ phoneNumber, address, contactLineId }) =>
      data(http.put(LINE.CONTACT, { phoneNumber, address, ...(contactLineId !== undefined && { contactLineId }) }))
  };
}
