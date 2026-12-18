function serializeUser(user) {
  return {
    id: user.userId,
    email: user.email,
    firstName: user.firstName,
    lastName: user.lastName,
    role: user.role,
    profileImage: user.profileImage,
    phoneNumber: user.phoneNumber,
    address: user.address,
    isActive: user.isActive,
    emailVerified: user.emailVerified,
    lastLogin: user.lastLogin,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt
  };
}

// The session pair every sign-in (password or LINE) answers with.
function serializeSession(result) {
  return {
    token: result.token,
    accessToken: result.accessToken,
    refreshToken: result.refreshToken,
    accessTokenExpiresAt: result.accessTokenExpiresAt,
    refreshTokenExpiresAt: result.refreshTokenExpiresAt,
    sessionId: result.sessionId,
    tokenType: result.tokenType,
    user: serializeUser(result.user)
  };
}

module.exports = { serializeUser, serializeSession };
