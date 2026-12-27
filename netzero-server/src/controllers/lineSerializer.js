const toIso = (seconds) =>
  Number.isSafeInteger(seconds) ? new Date(seconds * 1000).toISOString() : null;

// Times from the services are epoch seconds; responses carry ISO strings.
function serializeConnect(result) {
  return { linkedAt: toIso(result.linkedAt), movedReservationCount: result.movedReservationCount };
}

function serializeLinkStatus(status) {
  return {
    isLinked: status.isLinked === true,
    linkedAt: toIso(status.linkedAt),
    maskedAccount: status.maskedAccount ?? null,
    contactLineId: status.contactLineId ?? null,
    undoOffer: status.undoOffer ? { expiresAt: toIso(status.undoOffer.expiresAt) } : null
  };
}

// `contactLineId` is present only when the request saved it.
function serializeContact(user) {
  return {
    phoneNumber: user.phoneNumber ?? null,
    address: user.address ?? null,
    ...(user.contactLineId !== undefined && { contactLineId: user.contactLineId })
  };
}

function serializeOrderTicket(ticket) {
  return {
    productId: ticket.productId,
    quantity: ticket.quantity,
    expiresAt: toIso(ticket.expiresAt)
  };
}

module.exports = { serializeConnect, serializeLinkStatus, serializeContact, serializeOrderTicket };
