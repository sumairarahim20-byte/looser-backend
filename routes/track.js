import { Router } from 'express';
import { store } from '../services/store.js';

export const trackRouter = Router();

trackRouter.get('/:trackingNumber', async (req, res) => {
  const trackingNumber = String(req.params.trackingNumber || '').trim().toUpperCase();
  if (!trackingNumber) {
    res.status(400).json({ success: false, message: 'Tracking number is required.' });
    return;
  }

  const booking = await store.findBookingByTracking(trackingNumber);
  if (!booking) {
    res.status(404).json({
      success: false,
      message: `No booking found for tracking ID ${trackingNumber}.`,
    });
    return;
  }

  const profile = await store.findProviderProfileById(booking.providerProfile);
  const providerUser = await store.findUserById(booking.provider);

  res.json({
    success: true,
    tracking: {
      trackingNumber: booking.trackingNumber,
      serviceTitle: booking.serviceTitle,
      category: booking.category,
      area: booking.area,
      city: booking.city,
      scheduledDate: booking.scheduledDate,
      timeSlot: booking.timeSlot,
      status: booking.status,
      paymentStatus: booking.paymentStatus,
      providerName: profile?.businessName || providerUser?.name || 'Sahulat Specialist',
      providerVerified: profile?.verificationStatus === 'verified',
      statusHistory: booking.statusHistory.map((h) => ({
        _id: h._id,
        status: h.status,
        note: h.note,
        role: h.role,
        timestamp: h.timestamp,
      })),
    },
  });
});
