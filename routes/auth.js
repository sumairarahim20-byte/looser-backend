import bcrypt from 'bcryptjs';
import { Router } from 'express';
import { env } from '../config/env.js';
import {
  clearAuthCookie,
  requireAuth,
  setAuthCookie,
  signAuthToken,
  timingSafeCompare,
} from '../middleware/auth.js';
import { TIME_SLOTS } from '../seed/seedData.js';
import { store } from '../services/store.js';
import { sanitizeUser } from '../utils/serialize.js';

export const authRouter = Router();

authRouter.get('/admin-status', async (_req, res) => {
  const adminCount = await store.countAdmins();
  const inviteConfigured = Boolean(env.adminInviteCode);
  res.json({
    success: true,
    inviteConfigured,
    needsFirstRunClaim: !inviteConfigured && adminCount === 0,
  });
});

authRouter.post('/register', async (req, res) => {
  try {
    const {
      name,
      email,
      password,
      role = 'customer',
      phone = '',
      city = 'Karachi',
      area = 'DHA Phase 6',
      address = '',
      businessName = '',
      inviteCode = '',
      language = 'en',
    } = req.body || {};

    if (typeof name !== 'string' || name.trim().length < 2) {
      res.status(400).json({ success: false, message: 'Full name is required.' });
      return;
    }
    if (typeof email !== 'string' || !/^\S+@\S+\.\S+$/.test(email.trim())) {
      res.status(400).json({ success: false, message: 'Valid email address is required.' });
      return;
    }
    if (typeof password !== 'string' || password.length < 6) {
      res.status(400).json({
        success: false,
        message: 'Password must be at least 6 characters.',
      });
      return;
    }

    const requestedRole = String(role);
    if (!['customer', 'provider', 'admin'].includes(requestedRole)) {
      res.status(400).json({ success: false, message: 'Invalid role selected.' });
      return;
    }

    if (requestedRole === 'admin') {
      if (!env.adminInviteCode) {
        res.status(403).json({
          success: false,
          message:
            'Admin invite code is not configured on the server. Use First-Run Admin Setup if no admin exists yet.',
        });
        return;
      }
      if (
        typeof inviteCode !== 'string' ||
        !timingSafeCompare(inviteCode.trim(), env.adminInviteCode)
      ) {
        res.status(403).json({
          success: false,
          message: 'Invalid admin invite code.',
        });
        return;
      }
    }

    if (requestedRole === 'provider' && (typeof businessName !== 'string' || !businessName.trim())) {
      res.status(400).json({
        success: false,
        message: 'Business or trade name is required for providers.',
      });
      return;
    }

    const existing = await store.findUserByEmail(email);
    if (existing) {
      res.status(409).json({
        success: false,
        message: 'An account with this email already exists.',
      });
      return;
    }

    const passwordHash = await bcrypt.hash(password, 10);
    const user = await store.createUser({
      name: name.trim(),
      email: email.trim().toLowerCase(),
      passwordHash,
      role: requestedRole,
      phone: typeof phone === 'string' ? phone.trim() : '',
      city: typeof city === 'string' && city.trim() ? city.trim() : 'Karachi',
      area: typeof area === 'string' && area.trim() ? area.trim() : 'DHA Phase 6',
      address: typeof address === 'string' ? address.trim() : '',
      walletBalance: requestedRole === 'customer' ? 5000 : 0,
      avatar: '',
      language: language === 'ur' ? 'ur' : 'en',
    });

    let providerProfile = null;
    if (requestedRole === 'provider') {
      providerProfile = await store.createProviderProfile({
        user: user._id,
        businessName: String(businessName).trim(),
        bio: '',
        experienceYears: 2,
        city: user.city,
        areas: [user.area],
        categories: ['Home Services'],
        verificationStatus: 'pending',
        documents: [],
        availability: {
          days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
          slots: [...TIME_SLOTS],
          isAvailable: true,
        },
        ratingAverage: 0,
        reviewCount: 0,
        completedJobs: 0,
      });
    }

    const token = signAuthToken(user);
    setAuthCookie(res, token);

    res.status(201).json({
      success: true,
      token,
      user: sanitizeUser(user),
      providerProfile,
    });
  } catch (err) {
    res.status(500).json({
      success: false,
      message: err instanceof Error ? err.message : 'Registration failed.',
    });
  }
});

authRouter.post('/login', async (req, res) => {
  try {
    const { email, password } = req.body || {};
    if (typeof email !== 'string' || typeof password !== 'string') {
      res.status(400).json({ success: false, message: 'Email and password are required.' });
      return;
    }

    const user = await store.findUserByEmail(email);
    if (!user) {
      res.status(401).json({ success: false, message: 'Invalid email or password.' });
      return;
    }

    const valid = await bcrypt.compare(password, user.passwordHash);
    if (!valid) {
      res.status(401).json({ success: false, message: 'Invalid email or password.' });
      return;
    }

    const providerProfile =
      user.role === 'provider' ? await store.findProviderProfileByUser(user._id) : null;

    const token = signAuthToken(user);
    setAuthCookie(res, token);

    res.json({
      success: true,
      token,
      user: sanitizeUser(user),
      providerProfile,
    });
  } catch (err) {
    res.status(500).json({
      success: false,
      message: err instanceof Error ? err.message : 'Login failed.',
    });
  }
});

authRouter.post('/admin-claim', async (req, res) => {
  try {
    if (env.adminInviteCode) {
      res.status(403).json({
        success: false,
        message: 'Admin invite code is configured; use standard signup.',
      });
      return;
    }
    const adminCount = await store.countAdmins();
    if (adminCount > 0) {
      res.status(403).json({
        success: false,
        message: 'Initial admin console has already been claimed.',
      });
      return;
    }

    const { name = 'Tariq Mehmood', email, password } = req.body || {};
    if (typeof email !== 'string' || !/^\S+@\S+\.\S+$/.test(email.trim())) {
      res.status(400).json({ success: false, message: 'Valid admin email is required.' });
      return;
    }
    if (typeof password !== 'string' || password.length < 6) {
      res.status(400).json({
        success: false,
        message: 'Admin password must be at least 6 characters.',
      });
      return;
    }

    const existing = await store.findUserByEmail(email);
    if (existing) {
      res.status(409).json({ success: false, message: 'Email is already registered.' });
      return;
    }

    const passwordHash = await bcrypt.hash(password, 10);
    const admin = await store.createUser({
      name: typeof name === 'string' && name.trim() ? name.trim() : 'Sahulat Admin',
      email: email.trim().toLowerCase(),
      passwordHash,
      role: 'admin',
      phone: '',
      city: 'Karachi',
      area: 'DHA Phase 6',
      address: 'Sahulat Operations HQ',
      walletBalance: 0,
      avatar: '',
      language: 'en',
    });

    const token = signAuthToken(admin);
    setAuthCookie(res, token);

    res.status(201).json({
      success: true,
      token,
      user: sanitizeUser(admin),
      providerProfile: null,
    });
  } catch (err) {
    res.status(500).json({
      success: false,
      message: err instanceof Error ? err.message : 'Admin claim failed.',
    });
  }
});

authRouter.get('/me', requireAuth, async (req, res) => {
  const user = req.authUser;
  const providerProfile =
    user.role === 'provider' ? await store.findProviderProfileByUser(user._id) : null;
  const freshToken = signAuthToken(user);
  res.json({
    success: true,
    token: freshToken,
    user: sanitizeUser(user),
    providerProfile,
  });
});

authRouter.patch('/profile', requireAuth, async (req, res) => {
  try {
    const user = req.authUser;
    const { name, phone, city, area, address, language } = req.body || {};
    const patch = {};

    if (typeof name === 'string' && name.trim().length >= 2) patch.name = name.trim();
    if (typeof phone === 'string') patch.phone = phone.trim();
    if (typeof city === 'string' && city.trim()) patch.city = city.trim();
    if (typeof area === 'string' && area.trim()) patch.area = area.trim();
    if (typeof address === 'string') patch.address = address.trim();
    if (language === 'en' || language === 'ur') patch.language = language;

    const updated = await store.updateUser(user._id, patch);
    if (!updated) {
      res.status(404).json({ success: false, message: 'User not found.' });
      return;
    }

    res.json({
      success: true,
      user: sanitizeUser(updated),
    });
  } catch (err) {
    res.status(500).json({
      success: false,
      message: err instanceof Error ? err.message : 'Profile update failed.',
    });
  }
});

authRouter.post('/logout', (_req, res) => {
  clearAuthCookie(res);
  res.json({ success: true, message: 'Signed out.' });
});
