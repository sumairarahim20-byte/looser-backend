import mongoose, { Schema } from 'mongoose';

const PaymentSchema = new Schema(
  {
    booking: { type: Schema.Types.ObjectId, ref: 'Booking', required: true, index: true },
    customer: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    provider: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    trackingNumber: { type: String, required: true },
    amount: { type: Number, required: true, min: 0 },
    idempotencyKey: { type: String, required: true },
    transactionRef: { type: String, required: true, unique: true },
    method: { type: String, enum: ['sahulat_wallet'], default: 'sahulat_wallet' },
    status: { type: String, enum: ['completed', 'refunded'], default: 'completed' },
  },
  { timestamps: true }
);

PaymentSchema.index({ customer: 1, booking: 1, idempotencyKey: 1 }, { unique: true });

export const PaymentModel =
  mongoose.models.Payment || mongoose.model('Payment', PaymentSchema);
