const Booking = require('../models/Booking');
const ApiError = require('../utils/ApiError');
const asyncHandler = require('../utils/asyncHandler');

// Public tracking (QR code target). Returns ONLY non-sensitive fields: no address, phone, names or price.
exports.track = asyncHandler(async (req, res) => {
  const b = await Booking.findOne({ trackingId: req.params.trackingId.toUpperCase() });
  if (!b) throw new ApiError(404, 'No booking found with that tracking ID');
  res.json({
    success: true,
    booking: {
      trackingId: b.trackingId, serviceName: b.serviceName, category: b.category, area: b.area,
      scheduledStart: b.scheduledStart, status: b.status,
      history: b.statusHistory.map((h) => ({ status: h.status, at: h.at })),
    },
  });
});
