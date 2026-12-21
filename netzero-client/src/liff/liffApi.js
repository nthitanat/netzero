import { createLineApi } from '../api/line';
import { productEventsPath, productPath, RESERVATIONS, RESERVATIONS_MY, reservationCancel, USERS_ME } from '../api/endpoints';
import { liffHttp } from './liffSession';

// Every call the LIFF pages make, on the LIFF session's axios instance (never the website's).
// Each method returns `response.data.data`.
export function createLiffApi(http) {
  const data = async request => (await request).data.data;
  return {
    ...createLineApi(http),
    product: id => data(http.get(productPath(id))),
    productEvents: id => data(http.get(productEventsPath(id))),
    me: async () => (await data(http.get(USERS_ME)))?.user,
    // A reservation is a write: the transport never resends it, and neither does the page.
    reserve: body => data(http.post(RESERVATIONS, body)),
    myReservations: () => data(http.get(RESERVATIONS_MY)),
    cancel: id => data(http.post(reservationCancel(id)))
  };
}

export const liffApi = createLiffApi(liffHttp);
