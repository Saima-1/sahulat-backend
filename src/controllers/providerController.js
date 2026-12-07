const mongoose = require('mongoose');
const ProviderProfile = require('../models/ProviderProfile');
const Availability = require('../models/Availability');
const Booking = require('../models/Booking');
const ApiError = require('../utils/ApiError');
const asyncHandler = require('../utils/asyncHandler');
const { escapeRegex } = require('../utils/helpers');

// Public list of approved providers for the booking form.
exports.listApproved = asyncHandler(async (req, res) => {
  const filter = { status: 'approved' };
  if (req.query.category) filter.categories = req.query.category;
  if (req.query.area) filter.serviceAreas = new RegExp(`^${escapeRegex(req.query.area.trim())}$`, 'i');
  const profiles = await ProviderProfile.find(filter).populate('user', 'name').sort({ ratingAvg: -1 });
  res.json({
    success: true,
    providers: profiles.map((p) => ({
      id: p.user._id, name: p.user.name, categories: p.categories, serviceAreas: p.serviceAreas,
      experienceYears: p.experienceYears, bio: p.bio, verified: p.verified, ratingAvg: p.ratingAvg, ratingCount: p.ratingCount,
    })),
  });
});

// Busy slots + working hours so customers see availability before booking.
exports.publicAvailability = asyncHandler(async (req, res) => {
  const { id } = req.params;
  if (!mongoose.isValidObjectId(id)) throw new ApiError(400, 'Invalid provider id');
  const [avail, busy] = await Promise.all([
    Availability.findOne({ provider: id }),
    Booking.find({ provider: id, status: { $in: Booking.ACTIVE }, scheduledEnd: { $gte: new Date() } }).select('scheduledStart scheduledEnd -_id'),
  ]);
  res.json({ success: true, weekly: avail?.weekly || [], timeOff: avail?.timeOff || [], busy });
});

// ----- Provider's own calendar -----
exports.getMyAvailability = asyncHandler(async (req, res) => {
  const avail = await Availability.findOne({ provider: req.user._id });
  const busy = await Booking.find({ provider: req.user._id, status: { $in: Booking.ACTIVE } }).select('trackingId serviceName scheduledStart scheduledEnd status');
  res.json({ success: true, weekly: avail?.weekly || [], timeOff: avail?.timeOff || [], bookings: busy });
});

exports.saveMyAvailability = asyncHandler(async (req, res) => {
  const { weekly = [], timeOff = [] } = req.body;
  for (const w of weekly) if (w.start >= w.end) throw new ApiError(422, 'Working hours must end after they start');
  for (const t of timeOff) if (new Date(t.start) >= new Date(t.end)) throw new ApiError(422, 'Time off must end after it starts');
  const avail = await Availability.findOneAndUpdate(
    { provider: req.user._id }, { weekly, timeOff }, { new: true, upsert: true, runValidators: true, setDefaultsOnInsert: true }
  );
  res.json({ success: true, weekly: avail.weekly, timeOff: avail.timeOff });
});
