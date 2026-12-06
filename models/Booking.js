import mongoose, { Schema } from 'mongoose';

const StatusHistorySchema = new Schema(
  {
    status: {
      type: String,
      enum: ['Requested', 'Accepted', 'On the way', 'In Progress', 'Completed', 'Cancelled'],
      required: true,
    },
    note: { type: String, default: '' },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    updatedByName: { type: String, required: true },
    role: { type: String, enum: ['customer', 'provider', 'admin', 'system'], required: true },
    timestamp: { type: Date, default: Date.now, immutable: true },
  },
  { _id: true }
);

const BookingSchema = new Schema(
  {
    trackingNumber: { type: String, required: true, unique: true, index: true },
    customer: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    provider: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    providerProfile: {
      type: Schema.Types.ObjectId,
      ref: 'ProviderProfile',
      required: true,
    },
    service: { type: Schema.Types.ObjectId, ref: 'Service', required: true },
    serviceTitle: { type: String, required: true },
    category: {
      type: String,
      enum: ['Home Services', 'Health & Wellness', 'Bills & Errands', 'Tutoring'],
      required: true,
    },
    amount: { type: Number, required: true, min: 0 },
    scheduledDate: { type: String, required: true, index: true },
    timeSlot: { type: String, required: true },
    city: { type: String, required: true },
    area: { type: String, required: true, index: true },
    address: { type: String, required: true },
    notes: { type: String, default: '' },
    status: {
      type: String,
      enum: ['Requested', 'Accepted', 'On the way', 'In Progress', 'Completed', 'Cancelled'],
      default: 'Requested',
      index: true,
    },
    paymentStatus: {
      type: String,
      enum: ['unpaid', 'paid', 'refunded'],
      default: 'unpaid',
    },
    statusHistory: {
      type: [StatusHistorySchema],
      default: [],
    },
    hasReview: { type: Boolean, default: false },
  },
  { timestamps: true }
);

BookingSchema.index(
  { provider: 1, scheduledDate: 1, timeSlot: 1 },
  { partialFilterExpression: { status: { $ne: 'Cancelled' } } }
);

export const BookingModel =
  mongoose.models.Booking || mongoose.model('Booking', BookingSchema);
