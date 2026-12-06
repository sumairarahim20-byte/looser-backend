import { Router } from 'express';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { store } from '../services/store.js';
import { hydrateReview } from '../utils/serialize.js';

export const reviewsRouter = Router();

reviewsRouter.get('/', async (req, res) => {
  const serviceId = String(req.query.serviceId || '').trim() || undefined;
  const providerId = String(req.query.providerId || '').trim() || undefined;

  const reviews = await store.listReviews({ serviceId, providerId });
  const users = await store.getUsersByIds(reviews.map((r) => r.customer));

  res.json({
    success: true,
    reviews: reviews.map((r) => hydrateReview(r, users)),
  });
});

reviewsRouter.post('/', requireAuth, requireRole('customer'), async (req, res) => {
  try {
    const customer = req.authUser;
    const { bookingId, rating, comment = '' } = req.body || {};

    if (typeof bookingId !== 'string' || !bookingId) {
      res.status(400).json({ success: false, message: 'Booking ID is required.' });
      return;
    }
    const numericRating = Number(rating);
    if (!Number.isInteger(numericRating) || numericRating < 1 || numericRating > 5) {
      res.status(400).json({ success: false, message: 'Rating must be between 1 and 5.' });
      return;
    }

    const booking = await store.findBookingById(bookingId);
    if (!booking) {
      res.status(404).json({ success: false, message: 'Booking not found.' });
      return;
    }
    if (booking.customer !== customer._id) {
      res.status(403).json({ success: false, message: 'You can only review your own booking.' });
      return;
    }
    if (booking.status !== 'Completed') {
      res.status(400).json({
        success: false,
        message: 'Reviews can only be submitted after job completion.',
      });
      return;
    }

    const existing = await store.findReviewByBooking(booking._id);
    if (existing) {
      res.status(409).json({
        success: false,
        message: 'A review has already been submitted for this booking.',
      });
      return;
    }

    const review = await store.createReview({
      booking: booking._id,
      service: booking.service,
      provider: booking.provider,
      customer: customer._id,
      rating: numericRating,
      comment: typeof comment === 'string' ? comment.trim() : '',
    });

    await store.appendBookingHistory(booking._id, { hasReview: true });

    const serviceReviews = await store.listReviews({ serviceId: booking.service });
    const svcAvg =
      serviceReviews.reduce((acc, r) => acc + r.rating, 0) /
      Math.max(1, serviceReviews.length);
    await store.updateService(booking.service, {
      ratingAverage: Number(svcAvg.toFixed(2)),
      reviewCount: serviceReviews.length,
    });

    const providerReviews = await store.listReviews({ providerId: booking.provider });
    const provAvg =
      providerReviews.reduce((acc, r) => acc + r.rating, 0) /
      Math.max(1, providerReviews.length);
    await store.updateProviderProfile(booking.providerProfile, {
      ratingAverage: Number(provAvg.toFixed(2)),
      reviewCount: providerReviews.length,
    });

    await store.createNotification({
      user: booking.provider,
      title: `New ${numericRating}-Star Review`,
      message: `${customer.name} rated ${booking.serviceTitle} ${numericRating}/5.`,
      type: 'booking',
      bookingId: booking._id,
      isRead: false,
    });

    res.status(201).json({
      success: true,
      review: {
        ...review,
        customer: { _id: customer._id, name: customer.name },
      },
    });
  } catch (err) {
    res.status(500).json({
      success: false,
      message: err instanceof Error ? err.message : 'Failed to submit review.',
    });
  }
});
