import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { store } from '../services/store.js';

const COOKIE_NAME = 'sahulat_token';

export function signAuthToken(user) {
  return jwt.sign({ sub: user._id, role: user.role }, env.jwtSecret, {
    expiresIn: '7d',
  });
}

export function setAuthCookie(res, token) {
  res.cookie(COOKIE_NAME, token, {
    httpOnly: true,
    secure: true,
    sameSite: 'none',
    partitioned: true,
    maxAge: 7 * 24 * 60 * 60 * 1000,
    path: '/',
  });
}

export function clearAuthCookie(res) {
  res.clearCookie(COOKIE_NAME, {
    httpOnly: true,
    secure: true,
    sameSite: 'none',
    partitioned: true,
    path: '/',
  });
}

export function timingSafeCompare(a, b) {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export async function requireAuth(req, res, next) {
  try {
    const authHeader = req.headers.authorization;
    let token = '';
    let usedCookie = false;

    if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
      token = authHeader.slice(7).trim();
    } else if (req.cookies && typeof req.cookies[COOKIE_NAME] === 'string') {
      token = req.cookies[COOKIE_NAME].trim();
      usedCookie = true;
    }

    if (!token) {
      res.status(401).json({ success: false, message: 'Authentication required.' });
      return;
    }

    const mutating = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method.toUpperCase());
    if (usedCookie && mutating) {
      const requestedWith = req.headers['x-requested-with'];
      const origin = req.headers.origin;
      const host = req.headers['x-forwarded-host'] || req.headers.host || '';
      let originMatchesHost = false;
      if (typeof origin === 'string' && host) {
        try {
          originMatchesHost = new URL(origin).host === host;
        } catch {
          originMatchesHost = false;
        }
      }
      if (requestedWith !== 'SahulatSPA' && !originMatchesHost) {
        res.status(403).json({ success: false, message: 'CSRF verification failed.' });
        return;
      }
    }

    const decoded = jwt.verify(token, env.jwtSecret);
    const user = await store.findUserById(decoded.sub);
    if (!user) {
      res.status(401).json({ success: false, message: 'Session user not found.' });
      return;
    }

    req.authUser = user;
    req.authToken = token;
    req.usedCookieAuth = usedCookie;
    next();
  } catch {
    res.status(401).json({ success: false, message: 'Invalid or expired session token.' });
  }
}

export function requireRole(...allowedRoles) {
  return (req, res, next) => {
    if (!req.authUser) {
      res.status(401).json({ success: false, message: 'Authentication required.' });
      return;
    }
    if (!allowedRoles.includes(req.authUser.role)) {
      res.status(403).json({
        success: false,
        message: `Access denied. Required role: ${allowedRoles.join(' or ')}.`,
      });
      return;
    }
    next();
  };
}
