const AuthService = require('../services/AuthService');
const { serializeUser } = require('./userSerializer');
const { sendSuccess } = require('../middleware/response');

function sessionData(result) {
  return { token: result.token, accessToken: result.accessToken, refreshToken: result.refreshToken,
    accessTokenExpiresAt: result.accessTokenExpiresAt, refreshTokenExpiresAt: result.refreshTokenExpiresAt,
    sessionId: result.sessionId, tokenType: result.tokenType, user: serializeUser(result.user) };
}

async function register(req, res) {
  const result = await AuthService.register({ data: req.validated.body });
  return sendSuccess(res, {
    message: 'User registered successfully',
    data: sessionData(result),
    statusCode: 201
  });
}

async function login(req, res) {
  const { email, password } = req.validated.body;
  const result = await AuthService.login({ email, password });
  return sendSuccess(res, {
    message: 'Login successful',
    data: sessionData(result)
  });
}

async function verifyToken(req, res) {
  const user = await AuthService.verifyToken({ actor: req.user });
  return sendSuccess(res, { message: 'Token is valid', data: { user: serializeUser(user) } });
}

async function logout(req, res) {
  const result = await AuthService.logout({ refreshToken: req.validated.body.refreshToken,
    clientProof: req.authClient, actor: req.user });
  return sendSuccess(res, { message: 'Logout successful', data: result });
}

async function refreshToken(req, res) {
  const result = await AuthService.refreshToken({ refreshToken: req.validated.body.refreshToken,
    clientProof: req.authClient });
  return sendSuccess(res, {
    message: 'Token refreshed successfully',
    data: sessionData(result)
  });
}

module.exports = { register, login, verifyToken, logout, refreshToken };
