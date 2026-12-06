import { Router } from 'express';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { SERVICE_CATEGORIES } from '../seed/seedData.js';
import { store } from '../services/store.js';
import { hydrateService } from '../utils/serialize.js';

export const servicesRouter = Router();

servicesRouter.get('/', async (req, res) => {
  const search = String(req.query.search || '').trim().toLowerCase();
  const category = String(req.query.category || '').trim();
  const area = String(req.query.area || '').trim();
  const city = String(req.query.city || '').trim();
  const verifiedOnly = String(req.query.verifiedOnly || '') === 'true';
  const sort = String(req.query.sort || 'popular');
  const page = Math.max(1, Number(req.query.page) || 1);
  const limit = Math.max(1, Math.min(50, Number(req.query.limit) || 9));

  const [services, profiles] = await Promise.all([
    store.listServices(),
    store.listProviderProfiles(),
  ]);
  const users = await store.getUsersByIds(services.map((s) => s.provider));
  const profileMap = new Map(profiles.map((p) => [p._id, p]));

  let list = services.map((s) => hydrateService(s, users, profileMap));

  if (search) {
    list = list.filter((s) => {
      const hay = `${s.title} ${s.description} ${s.category} ${s.area} ${s.city} ${s.providerProfile?.businessName || ''} ${s.provider?.name || ''}`.toLowerCase();
      return hay.includes(search);
    });
  }

  if (category && category !== 'All') {
    list = list.filter((s) => s.category === category);
  }
  if (area && area !== 'All') {
    list = list.filter((s) => s.area === area);
  }
  if (city && city !== 'All') {
    list = list.filter((s) => s.city === city);
  }
  if (verifiedOnly) {
    list = list.filter((s) => s.providerProfile?.verificationStatus === 'verified');
  }

  if (sort === 'rating') {
    list.sort((a, b) => b.ratingAverage - a.ratingAverage || b.bookingsCount - a.bookingsCount);
  } else if (sort === 'price_asc') {
    list.sort((a, b) => a.price - b.price);
  } else if (sort === 'price_desc') {
    list.sort((a, b) => b.price - a.price);
  } else {
    list.sort((a, b) => b.bookingsCount - a.bookingsCount || b.ratingAverage - a.ratingAverage);
  }

  const total = list.length;
  const pages = Math.max(1, Math.ceil(total / limit));
  const paginated = list.slice((page - 1) * limit, page * limit);

  res.json({
    success: true,
    services: paginated,
    categories: [...SERVICE_CATEGORIES],
    pagination: { page, limit, total, pages },
  });
});

servicesRouter.get('/mine', requireAuth, requireRole('provider'), async (req, res) => {
  const services = await store.listServices();
  const mine = services.filter((s) => s.provider === req.authUser._id);
  res.json({ success: true, services: mine });
});

servicesRouter.post('/', requireAuth, requireRole('provider'), async (req, res) => {
  try {
    const user = req.authUser;
    const profile = await store.findProviderProfileByUser(user._id);
    if (!profile) {
      res.status(400).json({
        success: false,
        message: 'Complete your provider profile first.',
      });
      return;
    }

    const {
      title,
      category = 'Home Services',
      description,
      price,
      durationMinutes = 60,
      city = profile.city || user.city,
      area = profile.areas[0] || user.area,
    } = req.body || {};

    if (typeof title !== 'string' || title.trim().length < 3) {
      res.status(400).json({ success: false, message: 'Service title is required.' });
      return;
    }
    if (!SERVICE_CATEGORIES.includes(String(category))) {
      res.status(400).json({ success: false, message: 'Invalid service category.' });
      return;
    }
    if (typeof description !== 'string' || description.trim().length < 5) {
      res.status(400).json({ success: false, message: 'Service description is required.' });
      return;
    }
    const numericPrice = Number(price);
    if (!Number.isFinite(numericPrice) || numericPrice < 100) {
      res.status(400).json({
        success: false,
        message: 'Price must be at least PKR 100.',
      });
      return;
    }

    const created = await store.createService({
      title: title.trim(),
      category: String(category),
      description: description.trim(),
      price: Math.round(numericPrice),
      durationMinutes: Math.max(15, Math.min(480, Number(durationMinutes) || 60)),
      city: String(city || 'Karachi').trim(),
      area: String(area || 'DHA Phase 6').trim(),
      provider: user._id,
      providerProfile: profile._id,
      ratingAverage: 0,
      reviewCount: 0,
      bookingsCount: 0,
      isActive: true,
    });

    res.status(201).json({ success: true, service: created });
  } catch (err) {
    res.status(500).json({
      success: false,
      message: err instanceof Error ? err.message : 'Failed to create service.',
    });
  }
});

servicesRouter.delete('/:id', requireAuth, requireRole('provider', 'admin'), async (req, res) => {
  const svc = await store.findServiceById(String(req.params.id));
  if (!svc || !svc.isActive) {
    res.status(404).json({ success: false, message: 'Service not found.' });
    return;
  }

  if (req.authUser.role !== 'admin' && svc.provider !== req.authUser._id) {
    res.status(403).json({
      success: false,
      message: 'You can only remove your own service listings.',
    });
    return;
  }

  await store.deleteService(svc._id);
  res.json({ success: true, message: 'Service removed from catalog.' });
});
