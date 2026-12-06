import { Router } from 'express';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { SERVICE_CATEGORIES } from '../seed/seedData.js';
import { store } from '../services/store.js';
import { hydrateBooking } from '../utils/serialize.js';

export const adminRouter = Router();

function escapeCsvCell(value) {
  const str = String(value ?? '');
  const safe = /^[=+\-@]/.test(str) ? `'${str}` : str;
  return `"${safe.replace(/"/g, '""')}"`;
}

async function getFilteredBookings(query) {
  const status = String(query.status || '').trim();
  const category = String(query.category || '').trim();
  const area = String(query.area || '').trim();
  const search = String(query.search || '').trim().toLowerCase();

  const allBookings = await store.listBookings();
  return allBookings.filter((b) => {
    if (status && status !== 'All' && b.status !== status) return false;
    if (category && category !== 'All' && b.category !== category) return false;
    if (area && area !== 'All' && b.area !== area) return false;
    if (search) {
      const hay = `${b.trackingNumber} ${b.serviceTitle} ${b.area} ${b.city} ${b.category}`.toLowerCase();
      if (!hay.includes(search)) return false;
    }
    return true;
  });
}

adminRouter.get('/analytics', requireAuth, requireRole('admin'), async (req, res) => {
  const [filtered, profiles, payments] = await Promise.all([
    getFilteredBookings(req.query),
    store.listProviderProfiles(),
    store.listAllPayments(),
  ]);

  const users = await store.getUsersByIds(filtered.flatMap((b) => [b.customer, b.provider]));
  const profileMap = new Map(profiles.map((p) => [p._id, p]));

  const completedBookings = filtered.filter((b) => b.status === 'Completed').length;
  const cancelledBookings = filtered.filter((b) => b.status === 'Cancelled').length;
  const activeBookings = filtered.length - completedBookings - cancelledBookings;

  const filteredIds = new Set(filtered.map((b) => b._id));
  const simulatedRevenue = payments
    .filter((p) => p.status === 'completed' && filteredIds.has(p.booking))
    .reduce((sum, p) => sum + p.amount, 0);

  const verifiedProviders = profiles.filter((p) => p.verificationStatus === 'verified').length;
  const pendingProviders = profiles.filter((p) => p.verificationStatus === 'pending').length;

  const categoryCounts = new Map();
  for (const cat of SERVICE_CATEGORIES) {
    categoryCounts.set(cat, { category: cat, bookings: 0, revenue: 0 });
  }
  for (const b of filtered) {
    const entry = categoryCounts.get(b.category) || {
      category: b.category,
      bookings: 0,
      revenue: 0,
    };
    entry.bookings += 1;
    if (b.paymentStatus === 'paid') entry.revenue += b.amount;
    categoryCounts.set(b.category, entry);
  }

  const areaMap = new Map();
  for (const b of filtered) {
    areaMap.set(b.area, (areaMap.get(b.area) || 0) + 1);
  }
  const byArea = [...areaMap.entries()]
    .map(([areaName, bookings]) => ({ area: areaName, bookings }))
    .sort((a, b) => b.bookings - a.bookings);

  const statusCounts = ['Requested', 'Accepted', 'On the way', 'In Progress', 'Completed', 'Cancelled'].map(
    (st) => ({
      status: st,
      count: filtered.filter((b) => b.status === st).length,
    })
  );

  const revenueByDay = new Map();
  for (let i = 6; i >= 0; i -= 1) {
    const d = new Date(Date.now() - i * 86400000).toISOString().slice(5, 10);
    revenueByDay.set(d, 0);
  }
  for (const b of filtered) {
    if (b.paymentStatus === 'paid') {
      const key = b.createdAt.slice(5, 10);
      revenueByDay.set(key, (revenueByDay.get(key) || 0) + b.amount);
    }
  }
  const revenueSeries = [...revenueByDay.entries()].map(([label, amount]) => ({
    label,
    amount,
  }));

  res.json({
    success: true,
    summary: {
      totalBookings: filtered.length,
      completedBookings,
      activeBookings,
      cancelledBookings,
      simulatedRevenue,
      verifiedProviders,
      pendingProviders,
    },
    byCategory: [...categoryCounts.values()],
    byArea,
    byStatus: statusCounts,
    revenueSeries,
    recentBookings: filtered.slice(0, 10).map((b) => hydrateBooking(b, users, profileMap)),
  });
});

adminRouter.get('/export-csv', requireAuth, requireRole('admin'), async (req, res) => {
  const filtered = await getFilteredBookings(req.query);
  const users = await store.getUsersByIds(filtered.flatMap((b) => [b.customer, b.provider]));

  const headers = [
    'TrackingNumber',
    'ServiceTitle',
    'Category',
    'CustomerName',
    'ProviderName',
    'City',
    'Area',
    'ScheduledDate',
    'TimeSlot',
    'AmountPKR',
    'Status',
    'PaymentStatus',
    'CreatedAt',
  ];

  const rows = filtered.map((b) => {
    const cust = users.get(b.customer);
    const prov = users.get(b.provider);
    return [
      b.trackingNumber,
      b.serviceTitle,
      b.category,
      cust?.name || '',
      prov?.name || '',
      b.city,
      b.area,
      b.scheduledDate,
      b.timeSlot,
      b.amount,
      b.status,
      b.paymentStatus,
      b.createdAt,
    ]
      .map(escapeCsvCell)
      .join(',');
  });

  const csv = [headers.join(','), ...rows].join('\n');
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="sahulat-report-${new Date().toISOString().slice(0, 10)}.csv"`
  );
  res.send(csv);
});
