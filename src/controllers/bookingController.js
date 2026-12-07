const Booking = require('../models/Booking');
const Service = require('../models/Service');
const User = require('../models/User');
const ProviderProfile = require('../models/ProviderProfile');
const Availability = require('../models/Availability');
const Transaction = require('../models/Transaction');
const ApiError = require('../utils/ApiError');
const asyncHandler = require('../utils/asyncHandler');
const notify = require('../utils/notify');
const { emitToUser, emitToRole } = require('../utils/socket');
const { generateTrackingId, generateReceiptNo, localParts, toMinutes, money } = require('../utils/helpers');
const { feePercent } = require('../config/env');
const PDFDocument = require('pdfkit');

const POPULATE = [
  { path: 'customer', select: 'name phone' },
  { path: 'provider', select: 'name phone' },
];

// Who may move a booking from which status to which. Everything else is rejected.
const TRANSITIONS = {
  provider: { pending: ['accepted', 'rejected'], accepted: ['in_progress', 'cancelled'], in_progress: ['completed'] },
  customer: { pending: ['cancelled'], accepted: ['cancelled'] },
  admin: { pending: ['cancelled', 'rejected'], accepted: ['cancelled'], in_progress: ['cancelled'] },
};

// Loads a booking only if the requester owns it (or is admin). Prevents reading other people's bookings.
async function loadOwnedBooking(id, user) {
  const booking = await Booking.findById(id).populate(POPULATE);
  if (!booking) throw new ApiError(404, 'Booking not found');
  const uid = String(user._id);
  const owns = user.role === 'admin' || String(booking.customer._id) === uid || String(booking.provider._id) === uid;
  if (!owns) throw new ApiError(404, 'Booking not found'); // 404 on purpose: do not reveal it exists
  return booking;
}

// Checks working hours, time off and overlapping bookings for a provider.
async function assertProviderFree(providerId, start, end) {
  const avail = await Availability.findOne({ provider: providerId });
  if (avail) {
    if (avail.weekly.length) {
      const s = localParts(start);
      const e = localParts(end);
      const fits = s.day === e.day && avail.weekly.some((w) => w.day === s.day && s.minutes >= toMinutes(w.start) && e.minutes <= toMinutes(w.end));
      if (!fits) throw new ApiError(409, 'The provider does not work at this time. Check their available hours.');
    }
    if (avail.timeOff.some((t) => t.start < end && t.end > start)) throw new ApiError(409, 'The provider is on leave at this time');
  }
  const clash = await Booking.exists({ provider: providerId, status: { $in: Booking.ACTIVE }, scheduledStart: { $lt: end }, scheduledEnd: { $gt: start } });
  if (clash) throw new ApiError(409, 'The provider already has a booking at this time. Please choose another slot.');
}

exports.create = asyncHandler(async (req, res) => {
  const { serviceId, providerId, scheduledStart, area, address, notes } = req.body;

  const service = await Service.findOne({ _id: serviceId, isActive: true });
  if (!service) throw new ApiError(404, 'Service not found');

  const profile = await ProviderProfile.findOne({ user: providerId, status: 'approved' });
  if (!profile) throw new ApiError(404, 'Provider not found or not approved');
  if (!profile.categories.includes(service.category)) throw new ApiError(422, 'This provider does not offer that type of service');
  const areaKey = area.trim().toLowerCase();
  if (!profile.serviceAreas.includes(areaKey)) throw new ApiError(422, 'This provider does not serve that area');

  const start = new Date(scheduledStart);
  if (start.getTime() < Date.now() + 30 * 60000) throw new ApiError(422, 'Please book at least 30 minutes ahead');
  const end = new Date(start.getTime() + service.durationMinutes * 60000);

  await assertProviderFree(providerId, start, end);

  let booking;
  try {
    booking = await Booking.create({
      trackingId: generateTrackingId(), customer: req.user._id, provider: providerId, service: service._id,
      serviceName: service.name, category: service.category, price: service.price,
      scheduledStart: start, scheduledEnd: end, area: areaKey, address, notes,
      statusHistory: [{ status: 'pending', changedBy: req.user._id, role: 'customer', note: 'Booking created' }],
    });
  } catch (err) {
    if (err.code === 11000) throw new ApiError(409, 'That slot was just taken. Please choose another time.');
    throw err;
  }

  await notify(providerId, { type: 'booking:new', title: 'New booking request', message: `${service.name} on ${start.toLocaleString('en-GB', { timeZone: 'Asia/Karachi' })} (${booking.trackingId})`, booking: booking._id });
  emitToRole('admin', 'booking:created', { trackingId: booking.trackingId });
  res.status(201).json({ success: true, booking });
});

// Customer: own bookings. Provider: jobs assigned to them.
exports.listMine = asyncHandler(async (req, res) => {
  const field = req.user.role === 'provider' ? 'provider' : 'customer';
  const filter = { [field]: req.user._id };
  if (req.query.status) filter.status = req.query.status;
  const bookings = await Booking.find(filter).populate(POPULATE).sort({ scheduledStart: -1 }).limit(200);
  res.json({ success: true, bookings });
});

exports.getOne = asyncHandler(async (req, res) => {
  const booking = await loadOwnedBooking(req.params.id, req.user);
  res.json({ success: true, booking });
});

// Moves a credited amount safely (atomic $inc) and records it.
async function creditWallet(userId, amount, type, bookingId, receiptNumber) {
  const u = await User.findByIdAndUpdate(userId, { $inc: { walletBalance: amount } }, { new: true });
  await Transaction.create({ user: userId, type, amount, status: 'success', balanceAfter: u.walletBalance, booking: bookingId, receiptNumber });
}

exports.updateStatus = asyncHandler(async (req, res) => {
  const { status: next, note } = req.body;
  const booking = await loadOwnedBooking(req.params.id, req.user);
  const role = req.user.role;

  // Providers/customers must be the booking's own provider/customer (checked in loadOwnedBooking + here).
  if (role === 'provider' && String(booking.provider._id) !== String(req.user._id)) throw new ApiError(403, 'Not your job');
  if (role === 'customer' && String(booking.customer._id) !== String(req.user._id)) throw new ApiError(403, 'Not your booking');

  const allowed = TRANSITIONS[role]?.[booking.status] || [];
  if (!allowed.includes(next)) throw new ApiError(409, `Cannot change a ${booking.status.replace('_', ' ')} booking to ${next.replace('_', ' ')}`);
  if (next === 'in_progress' && booking.payment.status !== 'paid') throw new ApiError(409, 'The customer has not paid yet');

  // Compare-and-set on the current status so two simultaneous requests cannot both succeed.
  const set = { status: next, slotLocked: Booking.ACTIVE.includes(next) };
  if (next === 'completed') set.platformFee = money((booking.price * feePercent) / 100);
  const updated = await Booking.findOneAndUpdate(
    { _id: booking._id, status: booking.status },
    { $set: set, $push: { statusHistory: { status: next, changedBy: req.user._id, role, note: note || '' } } },
    { new: true }
  ).populate(POPULATE);
  if (!updated) throw new ApiError(409, 'This booking was just updated by someone else. Refresh and try again.');

  // Money side-effects
  if (next === 'completed') {
    await creditWallet(booking.provider._id, money(booking.price - updated.platformFee), 'earning', booking._id, booking.payment.receiptNumber);
  }
  if ((next === 'cancelled' || next === 'rejected') && booking.payment.status === 'paid') {
    const flipped = await Booking.findOneAndUpdate({ _id: booking._id, 'payment.status': 'paid' }, { $set: { 'payment.status': 'refunded' } }, { new: true });
    if (flipped) { await creditWallet(booking.customer._id, booking.price, 'refund', booking._id, booking.payment.receiptNumber); updated.payment.status = 'refunded'; }
  }

  // Notify the other side + live update both
  const label = next.replace('_', ' ');
  const targets = [booking.customer._id, booking.provider._id].filter((id) => String(id) !== String(req.user._id));
  await Promise.all(targets.map((id) => notify(id, { type: 'booking:status', title: `Booking ${label}`, message: `${booking.serviceName} (${booking.trackingId}) is now ${label}.`, booking: booking._id })));
  [booking.customer._id, booking.provider._id].forEach((id) => emitToUser(id, 'booking:updated', { id: booking._id, status: next, trackingId: booking.trackingId }));
  emitToRole('admin', 'booking:updated', { id: booking._id, status: next });

  res.json({ success: true, booking: updated });
});

// ---------- Payments (simulated wallet, idempotent) ----------
exports.pay = asyncHandler(async (req, res) => {
  const key = req.headers['idempotency-key'];
  if (!key || key.length < 8 || key.length > 100) throw new ApiError(400, 'Idempotency-Key header (8-100 chars) is required');

  const booking = await Booking.findOne({ _id: req.params.id, customer: req.user._id });
  if (!booking) throw new ApiError(404, 'Booking not found');

  // Replay: the same key returns the original result and never charges twice.
  const replay = async (tx) => {
    if (String(tx.booking) !== String(booking._id)) throw new ApiError(409, 'This Idempotency-Key was used for a different booking');
    if (tx.status === 'success') return res.json({ success: true, replayed: true, receiptNumber: tx.receiptNumber, balance: tx.balanceAfter });
    if (tx.status === 'pending') throw new ApiError(409, 'This payment is still being processed');
    throw new ApiError(409, 'That attempt failed. Start a new payment.');
  };
  const existing = await Transaction.findOne({ user: req.user._id, idempotencyKey: key });
  if (existing) return replay(existing);

  if (booking.status !== 'accepted') throw new ApiError(409, 'You can pay once the provider has accepted the booking');
  if (booking.payment.status !== 'unpaid') throw new ApiError(409, 'This booking is already paid');

  let tx;
  try {
    tx = await Transaction.create({ user: req.user._id, type: 'payment', amount: booking.price, booking: booking._id, idempotencyKey: key });
  } catch (err) {
    if (err.code === 11000) return replay(await Transaction.findOne({ user: req.user._id, idempotencyKey: key }));
    throw err;
  }

  // Atomic debit: only succeeds if the balance is enough, so the wallet can never go negative.
  const debited = await User.findOneAndUpdate({ _id: req.user._id, walletBalance: { $gte: booking.price } }, { $inc: { walletBalance: -booking.price } }, { new: true });
  if (!debited) {
    tx.status = 'failed'; await tx.save();
    throw new ApiError(402, 'Insufficient wallet balance. Add funds and try again.');
  }

  const receiptNumber = generateReceiptNo();
  const marked = await Booking.findOneAndUpdate(
    { _id: booking._id, status: 'accepted', 'payment.status': 'unpaid' },
    { $set: { 'payment.status': 'paid', 'payment.paidAt': new Date(), 'payment.receiptNumber': receiptNumber } }
  );
  if (!marked) { // booking changed while paying: give the money back
    await User.findByIdAndUpdate(req.user._id, { $inc: { walletBalance: booking.price } });
    tx.status = 'failed'; await tx.save();
    throw new ApiError(409, 'Booking changed while paying. You were not charged.');
  }

  tx.status = 'success'; tx.balanceAfter = debited.walletBalance; tx.receiptNumber = receiptNumber; await tx.save();
  await notify(booking.provider, { type: 'payment', title: 'Payment received', message: `${booking.serviceName} (${booking.trackingId}) is paid. You can start the job.`, booking: booking._id });
  emitToUser(booking.provider, 'booking:updated', { id: booking._id, trackingId: booking.trackingId });
  res.json({ success: true, receiptNumber, balance: debited.walletBalance });
});

function receiptData(b) {
  return {
    receiptNumber: b.payment.receiptNumber, trackingId: b.trackingId, service: b.serviceName,
    customer: b.customer.name, provider: b.provider.name, amount: b.price,
    paidAt: b.payment.paidAt, scheduledStart: b.scheduledStart, address: b.address, status: b.payment.status,
  };
}

exports.receipt = asyncHandler(async (req, res) => {
  const b = await loadOwnedBooking(req.params.id, req.user);
  if (!b.payment.receiptNumber) throw new ApiError(404, 'No receipt yet: this booking has not been paid');
  res.json({ success: true, receipt: receiptData(b) });
});

exports.receiptPdf = asyncHandler(async (req, res) => {
  const b = await loadOwnedBooking(req.params.id, req.user);
  if (!b.payment.receiptNumber) throw new ApiError(404, 'No receipt yet: this booking has not been paid');
  const r = receiptData(b);
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${r.receiptNumber}.pdf"`);
  const doc = new PDFDocument({ margin: 50 });
  doc.pipe(res);
  doc.fontSize(22).text('Sahulat', { continued: true }).fontSize(12).text('   Payment receipt');
  doc.moveDown();
  const rows = [
    ['Receipt no.', r.receiptNumber], ['Tracking ID', r.trackingId], ['Service', r.service], ['Customer', r.customer],
    ['Provider', r.provider], ['Scheduled', new Date(r.scheduledStart).toLocaleString('en-GB', { timeZone: 'Asia/Karachi' })],
    ['Address', r.address], ['Paid on', new Date(r.paidAt).toLocaleString('en-GB', { timeZone: 'Asia/Karachi' })],
    ['Payment status', r.status], ['Amount', `PKR ${r.amount.toFixed(2)}`],
  ];
  rows.forEach(([k, v]) => doc.fontSize(11).fillColor('#555').text(k, { continued: true, width: 150 }).fillColor('#000').text(`   ${v}`));
  doc.end();
});
