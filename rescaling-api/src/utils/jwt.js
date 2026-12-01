const crypto = require('crypto');
const jwt = require('jsonwebtoken');

const EXPIRES_IN = process.env.JWT_EXPIRES_IN || '12h';

// Read at call time, so tests (and late .env loading) can set it.
const secret = () => process.env.JWT_SECRET;

function signAccessToken(user) {
  const jti = crypto.randomUUID();
  const token = jwt.sign({ sub: user.id, email: user.email, jti }, secret(), { expiresIn: EXPIRES_IN });
  return { token, jti };
}

function verifyAccessToken(token) {
  return jwt.verify(token, secret());
}

module.exports = { signAccessToken, verifyAccessToken };
