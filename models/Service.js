import mongoose, { Schema } from 'mongoose';

const ServiceSchema = new Schema(
  {
    title: { type: String, required: true, trim: true },
    category: {
      type: String,
      enum: ['Home Services', 'Health & Wellness', 'Bills & Errands', 'Tutoring'],
      required: true,
      index: true,
    },
    description: { type: String, required: true, trim: true },
    price: { type: Number, required: true, min: 100 },
    durationMinutes: { type: Number, default: 60, min: 15 },
    city: { type: String, required: true, index: true },
    area: { type: String, required: true, index: true },
    provider: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    providerProfile: {
      type: Schema.Types.ObjectId,
      ref: 'ProviderProfile',
      required: true,
    },
    ratingAverage: { type: Number, default: 0 },
    reviewCount: { type: Number, default: 0 },
    bookingsCount: { type: Number, default: 0 },
    isActive: { type: Boolean, default: true, index: true },
  },
  { timestamps: true }
);

export const ServiceModel =
  mongoose.models.Service || mongoose.model('Service', ServiceSchema);
