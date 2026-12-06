import crypto from 'crypto';
import { Router } from 'express';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { store } from '../services/store.js';
import { hydrateBooking } from '../utils/serialize.js';

export const paymentsRouter = Router();

paymentsRouter.get(
  '/wallet',
  requireAuth,
  requireRole('customer', 'provider'),
  async (req, res) => {
    const user = req.authUser;
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.max(1, Math.min(50, Number(req.query.limit) || 10));

    const allPayments = await store.listPaymentsForUser(user._id);
    const allBookings = await store.listBookings();
    const bookingMap = new Map(allBookings.map((b) => [b._id, b]));

    const total = allPayments.length;
    const pages = Math.max(1, Math.ceil(total / limit));
    const slice = allPayments.slice((page - 1) * limit, page * limit).map((p) => {
      const b = bookingMap.get(p.booking);
      return {
        ...p,
        booking: b
          ? {
              _id: b._id,
              trackingNumber: b.trackingNumber,
              serviceTitle: b.serviceTitle,
              status: b.status,
            }
          : p.booking,
      };
    });

    res.json({
      success: true,
      walletBalance: user.walletBalance,
      payments: slice,
      pagination: { page, limit, total, pages },
    });
  }
);

paymentsRouter.post(
  '/wallet/topup',
  requireAuth,
  requireRole('customer'),
  async (req, res) => {
    const amount = Number((req.body || {}).amount);
    if (!Number.isFinite(amount) || amount < 100 || amount > 100000) {
      res.status(400).json({
        success: false,
        message: 'Top-up amount must be between PKR 100 and PKR 100,000.',
      });
      return;
    }

    const updated = await store.adjustWalletBalance(req.authUser._id, Math.round(amount));
    if (!updated) {
      res.status(404).json({ success: false, message: 'User not found.' });
      return;
    }

    res.json({
      success: true,
      walletBalance: updated.walletBalance,
    });
  }
);

paymentsRouter.post(
  '/bookings/:bookingId/pay',
  requireAuth,
  requireRole('customer'),
  async (req, res) => {
    try {
      const customer = req.authUser;
      const bookingId = String(req.params.bookingId);
      const headerKey = req.headers['idempotency-key'];
      const bodyKey = (req.body || {}).idempotencyKey;
      const idempotencyKey =
        (typeof headerKey === 'string' && headerKey.trim()) ||
        (typeof bodyKey === 'string' && bodyKey.trim()) ||
        '';

      if (!idempotencyKey) {
        res.status(400).json({
          success: false,
          message: 'An Idempotency-Key is required for Sahulat Wallet checkout.',
        });
        return;
      }

      const booking = await store.findBookingById(bookingId);
      if (!booking) {
        res.status(404).json({ success: false, message: 'Booking not found.' });
        return;
      }
      if (booking.customer !== customer._id) {
        res.status(403).json({ success: false, message: 'Not your booking.' });
        return;
      }

      const existingIdempotent = await store.findPaymentByIdempotency(
        customer._id,
        booking._id,
        idempotencyKey
      );
      if (existingIdempotent) {
        const [users, profile] = await Promise.all([
          store.getUsersByIds([booking.customer, booking.provider]),
          store.findProviderProfileById(booking.providerProfile),
        ]);
        const profileMap = profile ? new Map([[profile._id, profile]]) : new Map();
        const freshCustomer = await store.findUserById(customer._id);
        res.json({
          success: true,
          idempotentReplay: true,
          payment: existingIdempotent,
          walletBalance: freshCustomer?.walletBalance ?? customer.walletBalance,
          booking: hydrateBooking(booking, users, profileMap),
        });
        return;
      }

      if (booking.status === 'Cancelled') {
        res.status(400).json({
          success: false,
          message: 'Cancelled bookings cannot be paid.',
        });
        return;
      }
      if (booking.paymentStatus === 'paid') {
        res.status(409).json({
          success: false,
          message: 'This booking has already been paid.',
        });
        return;
      }

      const deducted = await store.adjustWalletBalance(customer._id, -booking.amount);
      if (!deducted) {
        res.status(400).json({
          success: false,
          message: `Insufficient Sahulat Wallet balance. Needed PKR ${booking.amount.toLocaleString()}, available PKR ${customer.walletBalance.toLocaleString()}.`,
        });
        return;
      }

      await store.adjustWalletBalance(booking.provider, booking.amount);

      const transactionRef = `TXN-2026-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
      const payment = await store.createPayment({
        booking: booking._id,
        customer: customer._id,
        provider: booking.provider,
        trackingNumber: booking.trackingNumber,
        amount: booking.amount,
        idempotencyKey,
        transactionRef,
        method: 'sahulat_wallet',
        status: 'completed',
      });

      const updatedBooking = await store.appendBookingHistory(booking._id, {
        paymentStatus: 'paid',
      });

      await Promise.all([
        store.createNotification({
          user: customer._id,
          title: `Payment Receipt ${transactionRef}`,
          message: `Paid PKR ${booking.amount.toLocaleString()} for ${booking.trackingNumber} via Sahulat Wallet.`,
          type: 'payment',
          bookingId: booking._id,
          isRead: false,
        }),
        store.createNotification({
          user: booking.provider,
          title: `Wallet Credited (${booking.trackingNumber})`,
          message: `PKR ${booking.amount.toLocaleString()} received from ${customer.name} (${transactionRef}).`,
          type: 'payment',
          bookingId: booking._id,
          isRead: false,
        }),
      ]);

      const [users, profile] = await Promise.all([
        store.getUsersByIds([booking.customer, booking.provider]),
        store.findProviderProfileById(booking.providerProfile),
      ]);
      const profileMap = profile ? new Map([[profile._id, profile]]) : new Map();

      res.json({
        success: true,
        idempotentReplay: false,
        payment,
        walletBalance: deducted.walletBalance,
        booking: hydrateBooking(updatedBooking, users, profileMap),
      });
    } catch (err) {
      res.status(500).json({
        success: false,
        message: err instanceof Error ? err.message : 'Wallet payment failed.',
      });
    }
  }
);

paymentsRouter.get('/bookings/:bookingId/receipt', requireAuth, async (req, res) => {
  const user = req.authUser;
  const booking = await store.findBookingById(String(req.params.bookingId));
  if (!booking) {
    res.status(404).json({ success: false, message: 'Booking not found.' });
    return;
  }

  if (
    user.role !== 'admin' &&
    booking.customer !== user._id &&
    booking.provider !== user._id
  ) {
    res.status(403).json({ success: false, message: 'Access denied to this receipt.' });
    return;
  }

  const [payment, profile, users] = await Promise.all([
    store.findPaymentByBooking(booking._id),
    store.findProviderProfileById(booking.providerProfile),
    store.getUsersByIds([booking.customer, booking.provider]),
  ]);
  const profileMap = profile ? new Map([[profile._id, profile]]) : new Map();

  res.json({
    success: true,
    booking: hydrateBooking(booking, users, profileMap),
    payment,
    providerProfile: profile,
    issuedAt: payment?.createdAt || booking.createdAt,
    publicTrackingPath: `/track/${booking.trackingNumber}`,
  });
});
