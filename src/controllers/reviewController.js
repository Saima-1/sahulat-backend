const Booking = require('../models/Booking');
const Review = require('../models/Review');
const ProviderProfile = require('../models/ProviderProfile');
const ApiError = require('../utils/ApiError');
const asyncHandler = require('../utils/asyncHandler');
const notify = require('../utils/notify');

exports.create = asyncHandler(async (req, res) => {
  const { rating, comment } = req.body;
  const booking = await Booking.findOne({ _id: req.params.id, customer: req.user._id });
  if (!booking) throw new ApiError(404, 'Booking not found');
  if (booking.status !== 'completed') throw new ApiError(409, 'You can review a booking after it is completed');

  let review;
  try {
    review = await Review.create({ booking: booking._id, customer: req.user._id, provider: booking.provider, rating, comment });
  } catch (err) {
    if (err.code === 11000) throw new ApiError(409, 'You already reviewed this booking');
    throw err;
  }
  booking.reviewed = true; await booking.save();

  // Re-aggregate so the average is always exact.
  const [agg] = await Review.aggregate([{ $match: { provider: booking.provider } }, { $group: { _id: null, avg: { $avg: '$rating' }, count: { $sum: 1 } } }]);
  await ProviderProfile.findOneAndUpdate({ user: booking.provider }, { ratingAvg: Math.round(agg.avg * 10) / 10, ratingCount: agg.count });
  await notify(booking.provider, { type: 'review', title: 'New review', message: `You received ${rating} star${rating > 1 ? 's' : ''} for ${booking.serviceName}.`, booking: booking._id });
  res.status(201).json({ success: true, review });
});

exports.forBooking = asyncHandler(async (req, res) => {
  const booking = await Booking.findById(req.params.id);
  const uid = String(req.user._id);
  if (!booking || (req.user.role !== 'admin' && String(booking.customer) !== uid && String(booking.provider) !== uid)) throw new ApiError(404, 'Booking not found');
  res.json({ success: true, review: await Review.findOne({ booking: booking._id }) });
});

exports.forProvider = asyncHandler(async (req, res) => {
  const reviews = await Review.find({ provider: req.params.id }).populate('customer', 'name').sort({ createdAt: -1 }).limit(50);
  res.json({ success: true, reviews: reviews.map((r) => ({ rating: r.rating, comment: r.comment, customer: r.customer?.name, createdAt: r.createdAt })) });
});
