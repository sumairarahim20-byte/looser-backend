import mongoose, { Schema } from 'mongoose';

const ProviderDocumentSchema = new Schema(
  {
    url: { type: String, required: true },
    originalName: { type: String, required: true },
    mimeType: { type: String, required: true },
    publicId: { type: String, default: '' },
    uploadedAt: { type: Date, default: Date.now },
  },
  { _id: true }
);

const ProviderProfileSchema = new Schema(
  {
    user: { type: Schema.Types.ObjectId, ref: 'User', required: true, unique: true, index: true },
    businessName: { type: String, required: true, trim: true },
    bio: { type: String, default: '' },
    experienceYears: { type: Number, default: 2, min: 0, max: 60 },
    city: { type: String, default: 'Karachi' },
    areas: { type: [String], default: ['DHA Phase 6'] },
    categories: {
      type: [String],
      enum: ['Home Services', 'Health & Wellness', 'Bills & Errands', 'Tutoring'],
      default: ['Home Services'],
    },
    verificationStatus: {
      type: String,
      enum: ['pending', 'verified', 'rejected'],
      default: 'pending',
      index: true,
    },
    rejectionReason: { type: String, default: '' },
    documents: { type: [ProviderDocumentSchema], default: [] },
    availability: {
      days: { type: [String], default: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] },
      slots: {
        type: [String],
        default: ['09:00 - 11:00', '11:30 - 13:30', '14:30 - 16:30', '17:00 - 19:00'],
      },
      isAvailable: { type: Boolean, default: true },
    },
    ratingAverage: { type: Number, default: 0 },
    reviewCount: { type: Number, default: 0 },
    completedJobs: { type: Number, default: 0 },
  },
  { timestamps: true }
);

export const ProviderProfileModel =
  mongoose.models.ProviderProfile ||
  mongoose.model('ProviderProfile', ProviderProfileSchema);
