import { Router } from 'express';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { newId, store } from '../services/store.js';
import { hydrateBooking } from '../utils/serialize.js';

export const bookingsRouter = Router();

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

const PROVIDER_TRANSITIONS = {
  Requested: ['Accepted', 'Cancelled'],
  Accepted: ['On the way', 'Cancelled'],
  'On the way': ['In Progress'],
  'In Progress': ['Completed'],
  Completed: [],
  Cancelled: [],
};

bookingsRouter.get('/', requireAuth, async (req, res) => {
  const user = req.authUser;
  const status = String(req.query.status || '').trim();
  const area = String(req.query.area || '').trim();
  const search = String(req.query.search || '').trim().toLowerCase();
  const page = Math.max(1, Number(req.query.page) || 1);
  const limit = Math.max(1, Math.min(50, Number(req.query.limit) || 10));

  const all = await store.listBookings();
  let scoped = all;
  if (user.role === 'customer') {
    scoped = all.filter((b) => b.customer === user._id);
  } else if (user.role === 'provider') {
    scoped = all.filter((b) => b.provider === user._id);
  }

  if (status && status !== 'All') {
    scoped = scoped.filter((b) => b.status === status);
  }
  if (area && area !== 'All') {
    scoped = scoped.filter((b) => b.area === area);
  }
  if (search) {
    scoped = scoped.filter((b) => {
      const hay = `${b.trackingNumber} ${b.serviceTitle} ${b.area} ${b.city} ${b.category}`.toLowerCase();
      return hay.includes(search);
    });
  }

  const total = scoped.length;
  const pages = Math.max(1, Math.ceil(total / limit));
  const slice = scoped.slice((page - 1) * limit, page * limit);

  const userIds = slice.flatMap((b) => [b.customer, b.provider]);
  const [users, profiles] = await Promise.all([
    store.getUsersByIds(userIds),
    store.listProviderProfiles(),
  ]);
  const profileMap = new Map(profiles.map((p) => [p._id, p]));

  res.json({
    success: true,
    bookings: slice.map((b) => hydrateBooking(b, users, profileMap)),
    pagination: { page, limit, total, pages },
  });
});

bookingsRouter.post('/', requireAuth, requireRole('customer'), async (req, res) => {
  try {
    const customer = req.authUser;
    const { serviceId, scheduledDate, timeSlot, city, area, address, notes = '' } = req.body || {};

    if (typeof serviceId !== 'string' || !serviceId) {
      res.status(400).json({ success: false, message: 'Service ID is required.' });
      return;
    }
    if (typeof scheduledDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(scheduledDate)) {
      res.status(400).json({
        success: false,
        message: 'Valid scheduledDate (YYYY-MM-DD) is required.',
      });
      return;
    }
    if (typeof timeSlot !== 'string' || !timeSlot.trim()) {
      res.status(400).json({ success: false, message: 'Time slot is required.' });
      return;
    }
    if (typeof address !== 'string' || address.trim().length < 5) {
      res.status(400).json({ success: false, message: 'Street address is required.' });
      return;
    }

    const service = await store.findServiceById(serviceId);
    if (!service || !service.isActive) {
      res.status(404).json({ success: false, message: 'Selected service not found.' });
      return;
    }

    const providerProfile = await store.findProviderProfileById(service.providerProfile);
    if (!providerProfile) {
      res.status(404).json({ success: false, message: 'Provider profile unavailable.' });
      return;
    }

    if (!providerProfile.availability.isAvailable) {
      res.status(409).json({
        success: false,
        message: `${providerProfile.businessName} has temporarily paused new bookings.`,
      });
      return;
    }

    const dateObj = new Date(`${scheduledDate}T12:00:00Z`);
    const dayCode = WEEKDAYS[dateObj.getUTCDay()];
    if (
      providerProfile.availability.days.length > 0 &&
      !providerProfile.availability.days.includes(dayCode)
    ) {
      res.status(409).json({
        success: false,
        message: `Provider does not operate on ${dayCode}. Available days: ${providerProfile.availability.days.join(', ')}.`,
      });
      return;
    }

    if (
      providerProfile.availability.slots.length > 0 &&
      !providerProfile.availability.slots.includes(timeSlot.trim())
    ) {
      res.status(409).json({
        success: false,
        message: 'Selected time slot is unavailable for this provider.',
      });
      return;
    }

    const conflict = await store.hasSlotConflict(
      service.provider,
      scheduledDate,
      timeSlot.trim()
    );
    if (conflict) {
      res.status(409).json({
        success: false,
        message: `Time slot ${timeSlot} on ${scheduledDate} is already booked. Choose another window.`,
      });
      return;
    }

    const trackingNumber = await store.nextTrackingNumber();
    const now = new Date().toISOString();

    const created = await store.createBooking({
      trackingNumber,
      customer: customer._id,
      provider: service.provider,
      providerProfile: providerProfile._id,
      service: service._id,
      serviceTitle: service.title,
      category: service.category,
      amount: service.price,
      scheduledDate,
      timeSlot: timeSlot.trim(),
      city: typeof city === 'string' && city.trim() ? city.trim() : service.city,
      area: typeof area === 'string' && area.trim() ? area.trim() : service.area,
      address: address.trim(),
      notes: typeof notes === 'string' ? notes.trim() : '',
      status: 'Requested',
      paymentStatus: 'unpaid',
      statusHistory: [
        {
          _id: newId(),
          status: 'Requested',
          note: 'Booking created by customer.',
          updatedBy: customer._id,
          updatedByName: customer.name,
          role: 'customer',
          timestamp: now,
        },
      ],
      hasReview: false,
    });

    await store.updateService(service._id, {
      bookingsCount: service.bookingsCount + 1,
    });

    await store.createNotification({
      user: service.provider,
      title: `New Job Request ${trackingNumber}`,
      message: `${customer.name} booked ${service.title} in ${created.area} for ${scheduledDate} (${created.timeSlot}).`,
      type: 'booking',
      bookingId: created._id,
      isRead: false,
    });

    const users = await store.getUsersByIds([created.customer, created.provider]);
    const profileMap = new Map([[providerProfile._id, providerProfile]]);
    res.status(201).json({
      success: true,
      booking: hydrateBooking(created, users, profileMap),
    });
  } catch (err) {
    res.status(500).json({
      success: false,
      message: err instanceof Error ? err.message : 'Failed to create booking.',
    });
  }
});

bookingsRouter.patch('/:id/status', requireAuth, async (req, res) => {
  try {
    const actor = req.authUser;
    const bookingId = String(req.params.id);
    const { status, note = '' } = req.body || {};

    const booking = await store.findBookingById(bookingId);
    if (!booking) {
      res.status(404).json({ success: false, message: 'Booking not found.' });
      return;
    }

    const nextStatus = String(status);

    if (actor.role === 'customer') {
      if (booking.customer !== actor._id) {
        res.status(403).json({ success: false, message: 'Not your booking.' });
        return;
      }
      if (nextStatus !== 'Cancelled' || !['Requested', 'Accepted'].includes(booking.status)) {
        res.status(400).json({
          success: false,
          message: 'Customers can only cancel Requested or Accepted bookings.',
        });
        return;
      }
    } else if (actor.role === 'provider') {
      if (booking.provider !== actor._id) {
        res.status(403).json({ success: false, message: 'Not assigned to this booking.' });
        return;
      }
      const allowed = PROVIDER_TRANSITIONS[booking.status] || [];
      if (!allowed.includes(nextStatus)) {
        res.status(400).json({
          success: false,
          message: `Cannot transition booking from ${booking.status} to ${nextStatus}.`,
        });
        return;
      }
    } else if (actor.role === 'admin') {
      if (nextStatus !== 'Cancelled' || ['Completed', 'Cancelled'].includes(booking.status)) {
        res.status(400).json({
          success: false,
          message: 'Admins can only cancel active non-completed bookings.',
        });
        return;
      }
    }

    let nextPaymentStatus = booking.paymentStatus;
    if (nextStatus === 'Cancelled' && booking.paymentStatus === 'paid') {
      await store.adjustWalletBalance(booking.customer, booking.amount);
      await store.adjustWalletBalance(booking.provider, -booking.amount).catch(() => null);
      const payment = await store.findPaymentByBooking(booking._id);
      if (payment) {
        await store.updatePaymentStatus(payment._id, 'refunded');
      }
      nextPaymentStatus = 'refunded';
    }

    const updated = await store.appendBookingHistory(
      booking._id,
      {
        status: nextStatus,
        paymentStatus: nextPaymentStatus,
      },
      {
        _id: newId(),
        status: nextStatus,
        note:
          typeof note === 'string' && note.trim()
            ? note.trim()
            : `Status updated to ${nextStatus}.`,
        updatedBy: actor._id,
        updatedByName: actor.name,
        role: actor.role,
        timestamp: new Date().toISOString(),
      }
    );

    if (nextStatus === 'Completed') {
      const profile = await store.findProviderProfileById(booking.providerProfile);
      if (profile) {
        await store.updateProviderProfile(profile._id, {
          completedJobs: profile.completedJobs + 1,
        });
      }
    }

    const notifyTarget = actor.role === 'provider' ? booking.customer : booking.provider;
    await store.createNotification({
      user: notifyTarget,
      title: `Booking ${booking.trackingNumber}: ${nextStatus}`,
      message: `${booking.serviceTitle} is now ${nextStatus}.${nextPaymentStatus === 'refunded' ? ` PKR ${booking.amount.toLocaleString()} refunded to wallet.` : ''}`,
      type: 'booking',
      bookingId: booking._id,
      isRead: false,
    });

    const [users, profile] = await Promise.all([
      store.getUsersByIds([booking.customer, booking.provider]),
      store.findProviderProfileById(booking.providerProfile),
    ]);
    const profileMap = profile ? new Map([[profile._id, profile]]) : new Map();

    res.json({
      success: true,
      booking: hydrateBooking(updated, users, profileMap),
    });
  } catch (err) {
    res.status(500).json({
      success: false,
      message: err instanceof Error ? err.message : 'Status update failed.',
    });
  }
});
