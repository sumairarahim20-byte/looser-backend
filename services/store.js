import crypto from 'crypto';
import fs from 'fs';
import mongoose from 'mongoose';
import path from 'path';
import { env } from '../config/env.js';
import { BookingModel } from '../models/Booking.js';
import { NotificationModel } from '../models/Notification.js';
import { PaymentModel } from '../models/Payment.js';
import { ProviderProfileModel } from '../models/ProviderProfile.js';
import { ReviewModel } from '../models/Review.js';
import { ServiceModel } from '../models/Service.js';
import { UserModel } from '../models/User.js';
import { createSyntheticDataset } from '../seed/seedData.js';

const DATA_DIR = path.resolve(process.cwd(), 'backend/data');
const DB_FILE = path.join(DATA_DIR, 'sahulat-db.json');

let usingMongo = false;
let initialized = false;
let localDb = null;

function toPlain(doc) {
  const obj = JSON.parse(JSON.stringify(doc));
  if (obj && typeof obj._id === 'object' && obj._id !== null) {
    obj._id = String(obj._id);
  }
  return obj;
}

function persistLocal() {
  if (!localDb) return;
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmpFile = `${DB_FILE}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(localDb, null, 2), 'utf8');
  fs.renameSync(tmpFile, DB_FILE);
}

export function newId() {
  return usingMongo
    ? new mongoose.Types.ObjectId().toHexString()
    : crypto.randomBytes(12).toString('hex');
}

export function isMongoConnected() {
  return usingMongo;
}

export async function initDatabase() {
  if (initialized) return;

  if (env.mongodbUri) {
    try {
      await mongoose.connect(env.mongodbUri, { serverSelectionTimeoutMS: 5000 });
      usingMongo = true;
      const existingUsers = await UserModel.countDocuments();
      if (existingUsers === 0) {
        const seed = await createSyntheticDataset();
        await UserModel.insertMany(seed.users);
        await ProviderProfileModel.insertMany(seed.providerProfiles);
        await ServiceModel.insertMany(seed.services);
        await BookingModel.insertMany(seed.bookings);
        await PaymentModel.insertMany(seed.payments);
        await ReviewModel.insertMany(seed.reviews);
        await NotificationModel.insertMany(seed.notifications);
      }
      initialized = true;
      console.log('[Sahulat DB] Connected to MongoDB via Mongoose');
      return;
    } catch (err) {
      console.warn(
        '[Sahulat DB] MongoDB connection failed, falling back to persistent local JSON store:',
        err instanceof Error ? err.message : String(err)
      );
    }
  }

  fs.mkdirSync(DATA_DIR, { recursive: true });
  if (fs.existsSync(DB_FILE)) {
    try {
      const raw = fs.readFileSync(DB_FILE, 'utf8');
      localDb = JSON.parse(raw);
    } catch {
      localDb = await createSyntheticDataset();
      persistLocal();
    }
  } else {
    localDb = await createSyntheticDataset();
    persistLocal();
  }
  initialized = true;
  console.log('[Sahulat DB] Using persistent local JSON store at backend/data/sahulat-db.json');
}

function db() {
  if (!localDb) {
    throw new Error('Local store not initialized');
  }
  return localDb;
}

export const store = {
  async countAdmins() {
    if (usingMongo) {
      return UserModel.countDocuments({ role: 'admin' });
    }
    return db().users.filter((u) => u.role === 'admin').length;
  },

  async findUserByEmail(email) {
    const clean = email.trim().toLowerCase();
    if (usingMongo) {
      const doc = await UserModel.findOne({ email: clean }).lean();
      return doc ? toPlain(doc) : null;
    }
    return db().users.find((u) => u.email.toLowerCase() === clean) || null;
  },

  async findUserById(id) {
    if (usingMongo) {
      if (!mongoose.isValidObjectId(id)) return null;
      const doc = await UserModel.findById(id).lean();
      return doc ? toPlain(doc) : null;
    }
    return db().users.find((u) => u._id === id) || null;
  },

  async getUsersByIds(ids) {
    const unique = [...new Set(ids.filter(Boolean))];
    const map = new Map();
    if (unique.length === 0) return map;
    if (usingMongo) {
      const validIds = unique.filter((id) => mongoose.isValidObjectId(id));
      const docs = await UserModel.find({ _id: { $in: validIds } }).lean();
      for (const d of docs) {
        const plain = toPlain(d);
        map.set(plain._id, plain);
      }
      return map;
    }
    for (const u of db().users) {
      if (unique.includes(u._id)) map.set(u._id, u);
    }
    return map;
  },

  async createUser(data) {
    const now = new Date().toISOString();
    if (usingMongo) {
      const doc = await UserModel.create(data);
      return toPlain(doc.toObject());
    }
    const record = {
      ...data,
      _id: newId(),
      createdAt: now,
      updatedAt: now,
    };
    db().users.push(record);
    persistLocal();
    return record;
  },

  async updateUser(id, patch) {
    const now = new Date().toISOString();
    if (usingMongo) {
      const doc = await UserModel.findByIdAndUpdate(
        id,
        { $set: patch },
        { new: true }
      ).lean();
      return doc ? toPlain(doc) : null;
    }
    const user = db().users.find((u) => u._id === id);
    if (!user) return null;
    Object.assign(user, patch, { updatedAt: now });
    persistLocal();
    return user;
  },

  async adjustWalletBalance(id, delta) {
    if (usingMongo) {
      const filter = { _id: id };
      if (delta < 0) {
        filter.walletBalance = { $gte: Math.abs(delta) };
      }
      const doc = await UserModel.findOneAndUpdate(
        filter,
        { $inc: { walletBalance: delta } },
        { new: true }
      ).lean();
      return doc ? toPlain(doc) : null;
    }
    const user = db().users.find((u) => u._id === id);
    if (!user) return null;
    if (delta < 0 && user.walletBalance < Math.abs(delta)) return null;
    user.walletBalance = Number((user.walletBalance + delta).toFixed(2));
    user.updatedAt = new Date().toISOString();
    persistLocal();
    return user;
  },

  async findProviderProfileByUser(userId) {
    if (usingMongo) {
      if (!mongoose.isValidObjectId(userId)) return null;
      const doc = await ProviderProfileModel.findOne({ user: userId }).lean();
      return doc ? toPlain(doc) : null;
    }
    return db().providerProfiles.find((p) => p.user === userId) || null;
  },

  async findProviderProfileById(id) {
    if (usingMongo) {
      if (!mongoose.isValidObjectId(id)) return null;
      const doc = await ProviderProfileModel.findById(id).lean();
      return doc ? toPlain(doc) : null;
    }
    return db().providerProfiles.find((p) => p._id === id) || null;
  },

  async listProviderProfiles() {
    if (usingMongo) {
      const docs = await ProviderProfileModel.find().sort({ createdAt: -1 }).lean();
      return docs.map((d) => toPlain(d));
    }
    return [...db().providerProfiles].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  },

  async createProviderProfile(data) {
    const now = new Date().toISOString();
    if (usingMongo) {
      const doc = await ProviderProfileModel.create(data);
      return toPlain(doc.toObject());
    }
    const record = {
      ...data,
      _id: newId(),
      createdAt: now,
      updatedAt: now,
    };
    db().providerProfiles.push(record);
    persistLocal();
    return record;
  },

  async updateProviderProfile(id, patch) {
    const now = new Date().toISOString();
    if (usingMongo) {
      const doc = await ProviderProfileModel.findByIdAndUpdate(
        id,
        { $set: patch },
        { new: true }
      ).lean();
      return doc ? toPlain(doc) : null;
    }
    const profile = db().providerProfiles.find((p) => p._id === id);
    if (!profile) return null;
    Object.assign(profile, patch, { updatedAt: now });
    persistLocal();
    return profile;
  },

  async listServices() {
    if (usingMongo) {
      const docs = await ServiceModel.find({ isActive: true }).sort({ createdAt: -1 }).lean();
      return docs.map((d) => toPlain(d));
    }
    return db()
      .services.filter((s) => s.isActive)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  },

  async findServiceById(id) {
    if (usingMongo) {
      if (!mongoose.isValidObjectId(id)) return null;
      const doc = await ServiceModel.findById(id).lean();
      return doc ? toPlain(doc) : null;
    }
    return db().services.find((s) => s._id === id) || null;
  },

  async createService(data) {
    const now = new Date().toISOString();
    if (usingMongo) {
      const doc = await ServiceModel.create(data);
      return toPlain(doc.toObject());
    }
    const record = {
      ...data,
      _id: newId(),
      createdAt: now,
      updatedAt: now,
    };
    db().services.unshift(record);
    persistLocal();
    return record;
  },

  async updateService(id, patch) {
    const now = new Date().toISOString();
    if (usingMongo) {
      const doc = await ServiceModel.findByIdAndUpdate(
        id,
        { $set: patch },
        { new: true }
      ).lean();
      return doc ? toPlain(doc) : null;
    }
    const svc = db().services.find((s) => s._id === id);
    if (!svc) return null;
    Object.assign(svc, patch, { updatedAt: now });
    persistLocal();
    return svc;
  },

  async deleteService(id) {
    if (usingMongo) {
      const res = await ServiceModel.findByIdAndUpdate(id, { $set: { isActive: false } });
      return Boolean(res);
    }
    const svc = db().services.find((s) => s._id === id);
    if (!svc) return false;
    svc.isActive = false;
    svc.updatedAt = new Date().toISOString();
    persistLocal();
    return true;
  },

  async listBookings() {
    if (usingMongo) {
      const docs = await BookingModel.find().sort({ createdAt: -1 }).lean();
      return docs.map((d) => toPlain(d));
    }
    return [...db().bookings].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  },

  async findBookingById(id) {
    if (usingMongo) {
      if (!mongoose.isValidObjectId(id)) return null;
      const doc = await BookingModel.findById(id).lean();
      return doc ? toPlain(doc) : null;
    }
    return db().bookings.find((b) => b._id === id) || null;
  },

  async findBookingByTracking(trackingNumber) {
    const clean = trackingNumber.trim().toUpperCase();
    if (usingMongo) {
      const doc = await BookingModel.findOne({ trackingNumber: clean }).lean();
      return doc ? toPlain(doc) : null;
    }
    return db().bookings.find((b) => b.trackingNumber.toUpperCase() === clean) || null;
  },

  async hasSlotConflict(providerId, scheduledDate, timeSlot) {
    if (usingMongo) {
      const existing = await BookingModel.findOne({
        provider: providerId,
        scheduledDate,
        timeSlot,
        status: { $ne: 'Cancelled' },
      }).lean();
      return Boolean(existing);
    }
    return db().bookings.some(
      (b) =>
        b.provider === providerId &&
        b.scheduledDate === scheduledDate &&
        b.timeSlot === timeSlot &&
        b.status !== 'Cancelled'
    );
  },

  async nextTrackingNumber() {
    if (usingMongo) {
      const count = await BookingModel.countDocuments();
      const seq = count + 1;
      let candidate = `SH-2026-${String(seq).padStart(4, '0')}`;
      let n = seq;
      while (await BookingModel.exists({ trackingNumber: candidate })) {
        n += 1;
        candidate = `SH-2026-${String(n).padStart(4, '0')}`;
      }
      return candidate;
    }
    db().bookingCounter += 1;
    const num = String(db().bookingCounter).padStart(4, '0');
    persistLocal();
    return `SH-2026-${num}`;
  },

  async createBooking(data) {
    const now = new Date().toISOString();
    if (usingMongo) {
      const doc = await BookingModel.create(data);
      return toPlain(doc.toObject());
    }
    const record = {
      ...data,
      _id: newId(),
      createdAt: now,
      updatedAt: now,
    };
    db().bookings.unshift(record);
    persistLocal();
    return record;
  },

  async appendBookingHistory(id, patch, historyEntry) {
    const now = new Date().toISOString();
    if (usingMongo) {
      const update = { $set: patch };
      if (historyEntry) {
        update.$push = { statusHistory: historyEntry };
      }
      const doc = await BookingModel.findByIdAndUpdate(id, update, { new: true }).lean();
      return doc ? toPlain(doc) : null;
    }
    const booking = db().bookings.find((b) => b._id === id);
    if (!booking) return null;
    Object.assign(booking, patch, { updatedAt: now });
    if (historyEntry) {
      booking.statusHistory = [...booking.statusHistory, historyEntry];
    }
    persistLocal();
    return booking;
  },

  async findPaymentByIdempotency(customerId, bookingId, idempotencyKey) {
    if (usingMongo) {
      const doc = await PaymentModel.findOne({
        customer: customerId,
        booking: bookingId,
        idempotencyKey,
      }).lean();
      return doc ? toPlain(doc) : null;
    }
    return (
      db().payments.find(
        (p) =>
          p.customer === customerId &&
          p.booking === bookingId &&
          p.idempotencyKey === idempotencyKey
      ) || null
    );
  },

  async findPaymentByBooking(bookingId) {
    if (usingMongo) {
      const doc = await PaymentModel.findOne({ booking: bookingId }).sort({ createdAt: -1 }).lean();
      return doc ? toPlain(doc) : null;
    }
    return db().payments.find((p) => p.booking === bookingId) || null;
  },

  async listPaymentsForUser(userId) {
    if (usingMongo) {
      const docs = await PaymentModel.find({
        $or: [{ customer: userId }, { provider: userId }],
      })
        .sort({ createdAt: -1 })
        .lean();
      return docs.map((d) => toPlain(d));
    }
    return db()
      .payments.filter((p) => p.customer === userId || p.provider === userId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  },

  async listAllPayments() {
    if (usingMongo) {
      const docs = await PaymentModel.find().sort({ createdAt: -1 }).lean();
      return docs.map((d) => toPlain(d));
    }
    return [...db().payments].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  },

  async createPayment(data) {
    const now = new Date().toISOString();
    if (usingMongo) {
      const doc = await PaymentModel.create(data);
      return toPlain(doc.toObject());
    }
    const record = {
      ...data,
      _id: newId(),
      createdAt: now,
      updatedAt: now,
    };
    db().payments.unshift(record);
    persistLocal();
    return record;
  },

  async updatePaymentStatus(id, status) {
    if (usingMongo) {
      const doc = await PaymentModel.findByIdAndUpdate(
        id,
        { $set: { status } },
        { new: true }
      ).lean();
      return doc ? toPlain(doc) : null;
    }
    const p = db().payments.find((item) => item._id === id);
    if (!p) return null;
    p.status = status;
    p.updatedAt = new Date().toISOString();
    persistLocal();
    return p;
  },

  async listReviews(filter) {
    if (usingMongo) {
      const q = {};
      if (filter?.serviceId) q.service = filter.serviceId;
      if (filter?.providerId) q.provider = filter.providerId;
      const docs = await ReviewModel.find(q).sort({ createdAt: -1 }).lean();
      return docs.map((d) => toPlain(d));
    }
    return db()
      .reviews.filter((r) => {
        if (filter?.serviceId && r.service !== filter.serviceId) return false;
        if (filter?.providerId && r.provider !== filter.providerId) return false;
        return true;
      })
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  },

  async findReviewByBooking(bookingId) {
    if (usingMongo) {
      const doc = await ReviewModel.findOne({ booking: bookingId }).lean();
      return doc ? toPlain(doc) : null;
    }
    return db().reviews.find((r) => r.booking === bookingId) || null;
  },

  async createReview(data) {
    const now = new Date().toISOString();
    if (usingMongo) {
      const doc = await ReviewModel.create(data);
      return toPlain(doc.toObject());
    }
    const record = {
      ...data,
      _id: newId(),
      createdAt: now,
      updatedAt: now,
    };
    db().reviews.unshift(record);
    persistLocal();
    return record;
  },

  async listNotificationsForUser(userId) {
    if (usingMongo) {
      const docs = await NotificationModel.find({ user: userId })
        .sort({ createdAt: -1 })
        .lean();
      return docs.map((d) => toPlain(d));
    }
    return db()
      .notifications.filter((n) => n.user === userId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  },

  async countUnreadNotifications(userId) {
    if (usingMongo) {
      return NotificationModel.countDocuments({ user: userId, isRead: false });
    }
    return db().notifications.filter((n) => n.user === userId && !n.isRead).length;
  },

  async createNotification(data) {
    const now = new Date().toISOString();
    if (usingMongo) {
      const doc = await NotificationModel.create(data);
      return toPlain(doc.toObject());
    }
    const record = {
      ...data,
      _id: newId(),
      createdAt: now,
      updatedAt: now,
    };
    db().notifications.unshift(record);
    persistLocal();
    return record;
  },

  async markNotificationRead(id, userId) {
    if (usingMongo) {
      const doc = await NotificationModel.findOneAndUpdate(
        { _id: id, user: userId },
        { $set: { isRead: true } },
        { new: true }
      ).lean();
      return doc ? toPlain(doc) : null;
    }
    const n = db().notifications.find((item) => item._id === id && item.user === userId);
    if (!n) return null;
    n.isRead = true;
    n.updatedAt = new Date().toISOString();
    persistLocal();
    return n;
  },

  async markAllNotificationsRead(userId) {
    if (usingMongo) {
      await NotificationModel.updateMany({ user: userId, isRead: false }, { $set: { isRead: true } });
      return;
    }
    const now = new Date().toISOString();
    for (const n of db().notifications) {
      if (n.user === userId && !n.isRead) {
        n.isRead = true;
        n.updatedAt = now;
      }
    }
    persistLocal();
  },
};
