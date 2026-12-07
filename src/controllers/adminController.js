const Booking = require('../models/Booking');
const User = require('../models/User');
const ProviderProfile = require('../models/ProviderProfile');
const cloudinary = require('../config/cloudinary');
const ApiError = require('../utils/ApiError');
const asyncHandler = require('../utils/asyncHandler');
const notify = require('../utils/notify');
const { escapeRegex } = require('../utils/helpers');
const PDFDocument = require('pdfkit');

// ---------- Dashboard ----------
exports.stats = asyncHandler(async (_req, res) => {
  const since = new Date(Date.now() - 14 * 86400000);
  const [byStatus, money, byCategory, byArea, perDay, users, pendingProviders] = await Promise.all([
    Booking.aggregate([{ $group: { _id: '$status', count: { $sum: 1 } } }]),
    Booking.aggregate([{ $match: { status: 'completed' } }, { $group: { _id: null, gross: { $sum: '$price' }, revenue: { $sum: '$platformFee' } } }]),
    Booking.aggregate([{ $group: { _id: '$category', count: { $sum: 1 }, gross: { $sum: { $cond: [{ $eq: ['$status', 'completed'] }, '$price', 0] } } } }]),
    Booking.aggregate([{ $group: { _id: '$area', count: { $sum: 1 } } }, { $sort: { count: -1 } }, { $limit: 10 }]),
    Booking.aggregate([{ $match: { createdAt: { $gte: since } } }, { $group: { _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } }, count: { $sum: 1 } } }, { $sort: { _id: 1 } }]),
    User.aggregate([{ $group: { _id: '$role', count: { $sum: 1 } } }]),
    ProviderProfile.countDocuments({ status: 'pending' }),
  ]);
  const statusCounts = Object.fromEntries(Booking.STATUSES.map((s) => [s, 0]));
  byStatus.forEach((s) => { statusCounts[s._id] = s.count; });
  res.json({
    success: true,
    stats: {
      totalBookings: Object.values(statusCounts).reduce((a, b) => a + b, 0),
      statusCounts,
      grossVolume: money[0]?.gross || 0,
      platformRevenue: money[0]?.revenue || 0,
      byCategory: byCategory.map((c) => ({ category: c._id, count: c.count, gross: c.gross })),
      byArea: byArea.map((a) => ({ area: a._id, count: a.count })),
      bookingsPerDay: perDay.map((d) => ({ date: d._id, count: d.count })),
      users: Object.fromEntries(users.map((u) => [u._id, u.count])),
      pendingProviders,
    },
  });
});

// ---------- Bookings (search + filters, shared with report exports) ----------
function bookingFilter(q) {
  const f = {};
  if (q.status) f.status = q.status;
  if (q.category) f.category = q.category;
  if (q.area) f.area = new RegExp(escapeRegex(q.area.trim()), 'i');
  if (q.q) {
    const rx = new RegExp(escapeRegex(q.q.trim()), 'i');
    f.$or = [{ trackingId: rx }, { serviceName: rx }, { address: rx }];
  }
  if (q.from || q.to) {
    f.scheduledStart = {};
    if (q.from) f.scheduledStart.$gte = new Date(q.from);
    if (q.to) f.scheduledStart.$lte = new Date(new Date(q.to).getTime() + 86399999);
  }
  return f;
}

exports.listBookings = asyncHandler(async (req, res) => {
  const page = Math.max(1, parseInt(req.query.page, 10) || 1);
  const limit = Math.min(50, parseInt(req.query.limit, 10) || 20);
  const filter = bookingFilter(req.query);
  const [bookings, total] = await Promise.all([
    Booking.find(filter).populate('customer', 'name').populate('provider', 'name').sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit),
    Booking.countDocuments(filter),
  ]);
  res.json({ success: true, bookings, total, page, pages: Math.ceil(total / limit) });
});

// ---------- Users ----------
exports.listUsers = asyncHandler(async (req, res) => {
  const filter = {};
  if (req.query.role) filter.role = req.query.role;
  if (req.query.q) { const rx = new RegExp(escapeRegex(req.query.q.trim()), 'i'); filter.$or = [{ name: rx }, { email: rx }]; }
  res.json({ success: true, users: await User.find(filter).sort({ createdAt: -1 }).limit(200) });
});

exports.setUserActive = asyncHandler(async (req, res) => {
  if (String(req.user._id) === req.params.id) throw new ApiError(400, 'You cannot disable your own account');
  const user = await User.findByIdAndUpdate(req.params.id, { isActive: !!req.body.isActive }, { new: true });
  if (!user) throw new ApiError(404, 'User not found');
  res.json({ success: true, user });
});

// ---------- Provider applications ----------
exports.listProviders = asyncHandler(async (req, res) => {
  const filter = req.query.status ? { status: req.query.status } : {};
  const profiles = await ProviderProfile.find(filter).populate('user', 'name email phone isActive').sort({ createdAt: -1 });
  res.json({
    success: true,
    providers: profiles.map((p) => ({
      ...p.toObject(),
      // Short-lived signed URLs (1 hour) because documents are stored as private "authenticated" assets.
      documents: p.documents.map((d) => ({
        label: d.label,
        url: cloudinary.url(d.publicId, { resource_type: d.resourceType, type: 'authenticated', sign_url: true, secure: true, format: d.format }),
      })),
    })),
  });
});

exports.reviewProvider = asyncHandler(async (req, res) => {
  const { decision, reason } = req.body; // 'approved' | 'rejected'
  const profile = await ProviderProfile.findById(req.params.id);
  if (!profile) throw new ApiError(404, 'Application not found');
  if (decision === 'rejected' && !reason) throw new ApiError(422, 'Please give a reason for rejecting');

  profile.status = decision;
  profile.verified = decision === 'approved';
  profile.rejectionReason = decision === 'rejected' ? reason : undefined;
  profile.reviewedBy = req.user._id;
  profile.reviewedAt = new Date();
  await profile.save();

  await notify(profile.user, {
    type: 'provider:review',
    title: decision === 'approved' ? 'You are approved and verified' : 'Application not approved',
    message: decision === 'approved' ? 'You can now receive bookings. Set your working hours in Availability.' : `Reason: ${reason}`,
  });
  res.json({ success: true, profile });
});

// ---------- Reports (CSV / PDF) ----------
const COLUMNS = [
  ['Tracking ID', (b) => b.trackingId], ['Service', (b) => b.serviceName], ['Category', (b) => b.category],
  ['Customer', (b) => b.customer?.name], ['Provider', (b) => b.provider?.name], ['Area', (b) => b.area],
  ['Scheduled', (b) => b.scheduledStart.toISOString()], ['Status', (b) => b.status], ['Payment', (b) => b.payment.status],
  ['Price', (b) => b.price], ['Platform fee', (b) => b.platformFee],
];

// Prefix risky cells with ' so Excel/Sheets never run them as formulas (CSV injection).
const csvCell = (v) => {
  let s = v === undefined || v === null ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
};

async function reportRows(query) {
  return Booking.find(bookingFilter(query)).populate('customer', 'name').populate('provider', 'name').sort({ createdAt: -1 }).limit(5000);
}

exports.exportCsv = asyncHandler(async (req, res) => {
  const rows = await reportRows(req.query);
  const lines = [COLUMNS.map((c) => csvCell(c[0])).join(',')];
  rows.forEach((b) => lines.push(COLUMNS.map((c) => csvCell(c[1](b))).join(',')));
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="sahulat-bookings.csv"');
  res.send(`\uFEFF${lines.join('\n')}`);
});

exports.exportPdf = asyncHandler(async (req, res) => {
  const rows = await reportRows(req.query);
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', 'attachment; filename="sahulat-bookings.pdf"');
  const doc = new PDFDocument({ margin: 36, size: 'A4', layout: 'landscape' });
  doc.pipe(res);
  doc.fontSize(18).text('Sahulat - Bookings report');
  doc.fontSize(9).fillColor('#555').text(`Generated ${new Date().toISOString()} | ${rows.length} bookings`).moveDown();
  const cols = [['Tracking', 90, (b) => b.trackingId], ['Service', 150, (b) => b.serviceName], ['Customer', 100, (b) => b.customer?.name], ['Provider', 100, (b) => b.provider?.name],
    ['Area', 70, (b) => b.area], ['Date', 80, (b) => b.scheduledStart.toISOString().slice(0, 10)], ['Status', 70, (b) => b.status], ['Price', 60, (b) => b.price]];
  const drawRow = (vals, bold) => {
    let x = 36; const y = doc.y;
    doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fillColor('#000').fontSize(8);
    cols.forEach((c, i) => { doc.text(String(vals[i] ?? ''), x, y, { width: c[1] - 4, height: 11, ellipsis: true, lineBreak: false }); x += c[1]; });
    doc.y = y + 14; doc.x = 36;
  };
  drawRow(cols.map((c) => c[0]), true);
  rows.forEach((b) => { if (doc.y > 540) { doc.addPage(); doc.y = 36; drawRow(cols.map((c) => c[0]), true); } drawRow(cols.map((c) => c[2](b))); });
  doc.end();
});
