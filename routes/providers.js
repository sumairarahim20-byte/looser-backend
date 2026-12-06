import { Router } from 'express';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { documentUpload } from '../middleware/upload.js';
import { SERVICE_CATEGORIES, TIME_SLOTS } from '../seed/seedData.js';
import { uploadProviderDocument } from '../services/cloudinary.js';
import { store } from '../services/store.js';
import { sanitizePublicUserSummary } from '../utils/serialize.js';

export const providersRouter = Router();

providersRouter.get('/me', requireAuth, requireRole('provider'), async (req, res) => {
  const profile = await store.findProviderProfileByUser(req.authUser._id);
  if (!profile) {
    res.status(404).json({ success: false, message: 'Provider profile not found.' });
    return;
  }
  res.json({ success: true, providerProfile: profile });
});

providersRouter.post(
  '/apply',
  requireAuth,
  requireRole('provider'),
  documentUpload.array('documents', 5),
  async (req, res) => {
    try {
      const user = req.authUser;
      let profile = await store.findProviderProfileByUser(user._id);

      const {
        businessName,
        bio = '',
        city = user.city,
        experienceYears = 2,
        categories = '',
        areas = '',
      } = req.body || {};

      if (typeof businessName !== 'string' || businessName.trim().length < 2) {
        res.status(400).json({ success: false, message: 'Business name is required.' });
        return;
      }

      const parsedCategories = String(categories || '')
        .split(',')
        .map((c) => c.trim())
        .filter((c) => SERVICE_CATEGORIES.includes(c));

      const parsedAreas = String(areas || '')
        .split(',')
        .map((a) => a.trim())
        .filter(Boolean);

      const files = req.files || [];
      const uploadedDocs = [];
      for (const file of files) {
        const doc = await uploadProviderDocument(file);
        uploadedDocs.push(doc);
      }

      if (!profile) {
        profile = await store.createProviderProfile({
          user: user._id,
          businessName: businessName.trim(),
          bio: String(bio || '').trim(),
          experienceYears: Math.max(0, Math.min(60, Number(experienceYears) || 2)),
          city: String(city || user.city).trim(),
          areas: parsedAreas.length > 0 ? parsedAreas : [user.area],
          categories: parsedCategories.length > 0 ? parsedCategories : ['Home Services'],
          verificationStatus: 'pending',
          documents: uploadedDocs,
          availability: {
            days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
            slots: [...TIME_SLOTS],
            isAvailable: true,
          },
          ratingAverage: 0,
          reviewCount: 0,
          completedJobs: 0,
        });
      } else {
        const mergedDocs = [...profile.documents, ...uploadedDocs];
        profile = await store.updateProviderProfile(profile._id, {
          businessName: businessName.trim(),
          bio: String(bio || '').trim(),
          experienceYears: Math.max(0, Math.min(60, Number(experienceYears) || 2)),
          city: String(city || user.city).trim(),
          areas: parsedAreas.length > 0 ? parsedAreas : profile.areas,
          categories: parsedCategories.length > 0 ? parsedCategories : profile.categories,
          documents: mergedDocs,
          verificationStatus:
            profile.verificationStatus === 'verified' ? 'verified' : 'pending',
          rejectionReason: '',
        });
      }

      res.json({
        success: true,
        message:
          uploadedDocs.length > 0
            ? `Application submitted with ${uploadedDocs.length} document(s) for admin review.`
            : 'Provider details updated and queued for verification.',
        providerProfile: profile,
      });
    } catch (err) {
      res.status(400).json({
        success: false,
        message: err instanceof Error ? err.message : 'Verification upload failed.',
      });
    }
  }
);

providersRouter.patch('/availability', requireAuth, requireRole('provider'), async (req, res) => {
  const profile = await store.findProviderProfileByUser(req.authUser._id);
  if (!profile) {
    res.status(404).json({ success: false, message: 'Provider profile not found.' });
    return;
  }

  const { days, slots, isAvailable } = req.body || {};
  if (!Array.isArray(days) || days.length === 0 || !Array.isArray(slots) || slots.length === 0) {
    res.status(400).json({
      success: false,
      message: 'Select at least one working day and one time slot.',
    });
    return;
  }

  const validDays = days.map((d) => String(d).trim()).filter(Boolean);
  const validSlots = slots.map((s) => String(s).trim()).filter(Boolean);

  const updated = await store.updateProviderProfile(profile._id, {
    availability: {
      days: validDays,
      slots: validSlots,
      isAvailable: typeof isAvailable === 'boolean' ? isAvailable : profile.availability.isAvailable,
    },
  });

  res.json({
    success: true,
    providerProfile: updated,
  });
});

providersRouter.get('/', requireAuth, requireRole('admin'), async (req, res) => {
  const verificationStatus = String(req.query.verificationStatus || '').trim();
  const search = String(req.query.search || '').trim().toLowerCase();
  const page = Math.max(1, Number(req.query.page) || 1);
  const limit = Math.max(1, Math.min(50, Number(req.query.limit) || 10));

  const profiles = await store.listProviderProfiles();
  const users = await store.getUsersByIds(profiles.map((p) => p.user));

  const filtered = profiles.filter((p) => {
    if (verificationStatus && p.verificationStatus !== verificationStatus) return false;
    if (search) {
      const user = users.get(p.user);
      const hay = `${p.businessName} ${p.city} ${p.areas.join(' ')} ${user?.name || ''} ${user?.email || ''}`.toLowerCase();
      if (!hay.includes(search)) return false;
    }
    return true;
  });

  const total = filtered.length;
  const pages = Math.max(1, Math.ceil(total / limit));
  const slice = filtered.slice((page - 1) * limit, page * limit).map((p) => ({
    ...p,
    user: sanitizePublicUserSummary(users.get(p.user)),
  }));

  res.json({
    success: true,
    providers: slice,
    pagination: { page, limit, total, pages },
  });
});

providersRouter.patch('/:id/verify', requireAuth, requireRole('admin'), async (req, res) => {
  const profileId = String(req.params.id);
  const { status, rejectionReason = '' } = req.body || {};

  if (status !== 'verified' && status !== 'rejected') {
    res.status(400).json({
      success: false,
      message: 'Status must be verified or rejected.',
    });
    return;
  }

  if (status === 'rejected' && (typeof rejectionReason !== 'string' || !rejectionReason.trim())) {
    res.status(400).json({
      success: false,
      message: 'Please provide a rejection reason.',
    });
    return;
  }

  const existing = await store.findProviderProfileById(profileId);
  if (!existing) {
    res.status(404).json({ success: false, message: 'Provider profile not found.' });
    return;
  }

  const updated = await store.updateProviderProfile(profileId, {
    verificationStatus: status,
    rejectionReason: status === 'rejected' ? String(rejectionReason).trim() : '',
  });

  await store.createNotification({
    user: existing.user,
    title:
      status === 'verified'
        ? 'Sahulat Verified Badge Approved'
        : 'Verification Application Update',
    message:
      status === 'verified'
        ? `Congratulations! ${existing.businessName} is now Sahulat Verified and visible to households.`
        : `Your verification for ${existing.businessName} was declined: ${String(rejectionReason).trim()}`,
    type: 'verification',
    isRead: false,
  });

  res.json({
    success: true,
    providerProfile: updated,
  });
});
