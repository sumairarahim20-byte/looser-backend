import { Router } from 'express';
import { requireAuth } from '../middleware/auth.js';
import { store } from '../services/store.js';

export const notificationsRouter = Router();

notificationsRouter.get('/', requireAuth, async (req, res) => {
  const user = req.authUser;
  const page = Math.max(1, Number(req.query.page) || 1);
  const limit = Math.max(1, Math.min(50, Number(req.query.limit) || 15));
  const unreadOnly = String(req.query.unreadOnly || '') === 'true';

  const all = await store.listNotificationsForUser(user._id);
  const unreadCount = all.filter((n) => !n.isRead).length;
  const filtered = unreadOnly ? all.filter((n) => !n.isRead) : all;

  const total = filtered.length;
  const pages = Math.max(1, Math.ceil(total / limit));
  const slice = filtered.slice((page - 1) * limit, page * limit);

  res.json({
    success: true,
    notifications: slice,
    unreadCount,
    pagination: { page, limit, total, pages },
  });
});

notificationsRouter.get('/unread-count', requireAuth, async (req, res) => {
  const unreadCount = await store.countUnreadNotifications(req.authUser._id);
  res.json({ success: true, unreadCount });
});

notificationsRouter.patch('/read-all', requireAuth, async (req, res) => {
  await store.markAllNotificationsRead(req.authUser._id);
  res.json({ success: true, unreadCount: 0 });
});

notificationsRouter.patch('/:id/read', requireAuth, async (req, res) => {
  const updated = await store.markNotificationRead(
    String(req.params.id),
    req.authUser._id
  );
  if (!updated) {
    res.status(404).json({ success: false, message: 'Notification not found.' });
    return;
  }
  const unreadCount = await store.countUnreadNotifications(req.authUser._id);
  res.json({ success: true, notification: updated, unreadCount });
});
