import { Router } from 'express';
import { requireAuth } from '../middleware/auth.js';
import { store } from '../services/store.js';

export const eventsRouter = Router();

/**
 * Polling endpoint replacing Socket.IO for live status changes,
 * new-job alerts, and notification badge synchronization.
 */
eventsRouter.get('/poll', requireAuth, async (req, res) => {
  const user = req.authUser;
  const sinceRaw = String(req.query.since || '').trim();
  const sinceMs = sinceRaw ? Date.parse(sinceRaw) : 0;

  const [notifications, bookings] = await Promise.all([
    store.listNotificationsForUser(user._id),
    store.listBookings(),
  ]);

  const unreadCount = notifications.filter((n) => !n.isRead).length;
  const newNotifications =
    sinceMs > 0
      ? notifications.filter((n) => Date.parse(n.createdAt) > sinceMs)
      : [];

  const relevantBookings =
    user.role === 'admin'
      ? bookings
      : user.role === 'provider'
        ? bookings.filter((b) => b.provider === user._id)
        : bookings.filter((b) => b.customer === user._id);

  const updatedBookingsCount =
    sinceMs > 0
      ? relevantBookings.filter((b) => Date.parse(b.updatedAt) > sinceMs).length
      : 0;

  res.json({
    success: true,
    serverTime: new Date().toISOString(),
    unreadCount,
    newNotifications,
    updatedBookingsCount,
    hasUpdates: newNotifications.length > 0 || updatedBookingsCount > 0,
  });
});
