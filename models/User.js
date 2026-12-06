import mongoose, { Schema } from 'mongoose';

const UserSchema = new Schema(
  {
    name: { type: String, required: true, trim: true },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    passwordHash: { type: String, required: true },
    role: { type: String, enum: ['customer', 'provider', 'admin'], default: 'customer', index: true },
    phone: { type: String, default: '' },
    city: { type: String, default: 'Karachi' },
    area: { type: String, default: 'DHA Phase 6' },
    address: { type: String, default: '' },
    walletBalance: { type: Number, default: 5000, min: 0 },
    avatar: { type: String, default: '' },
    language: { type: String, enum: ['en', 'ur'], default: 'en' },
  },
  { timestamps: true }
);

export const UserModel = mongoose.models.User || mongoose.model('User', UserSchema);
