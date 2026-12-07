const mongoose = require('mongoose');

const STATUSES = ['pending', 'accepted', 'in_progress', 'completed', 'cancelled', 'rejected'];
const ACTIVE = ['pending', 'accepted', 'in_progress'];

const historySchema = new mongoose.Schema(
  {
    status: { type: String, enum: STATUSES, required: true },
    changedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    role: String,
    note: { type: String, maxlength: 300 },
    at: { type: Date, default: Date.now },
  },
  { _id: false }
);

const bookingSchema = new mongoose.Schema(
  {
    trackingId: { type: String, required: true, unique: true, index: true },
    customer: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    provider: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    service: { type: mongoose.Schema.Types.ObjectId, ref: 'Service', required: true },
    serviceName: String, // snapshot so history stays correct if the service is edited later
    category: { type: String, enum: ['home', 'healthcare'], index: true },
    price: { type: Number, required: true },
    platformFee: { type: Number, default: 0 },
    scheduledStart: { type: Date, required: true },
    scheduledEnd: { type: Date, required: true },
    area: { type: String, required: true, lowercase: true, trim: true, index: true },
    address: { type: String, required: true, maxlength: 300 },
    notes: { type: String, maxlength: 500, default: '' },
    status: { type: String, enum: STATUSES, default: 'pending', index: true },
    // Append-only: the API never edits or removes entries.
    statusHistory: { type: [historySchema], default: [] },
    payment: {
      status: { type: String, enum: ['unpaid', 'paid', 'refunded'], default: 'unpaid' },
      paidAt: Date,
      receiptNumber: String,
    },
    reviewed: { type: Boolean, default: false },
    // true while the booking occupies the provider's time (pending/accepted/in_progress); used by the unique index below
    slotLocked: { type: Boolean, default: true },
  },
  { timestamps: true }
);

// Hard guarantee against double-booking a provider at the same start time (race-condition safe).
bookingSchema.index(
  { provider: 1, scheduledStart: 1 },
  { unique: true, partialFilterExpression: { slotLocked: true } }
);

bookingSchema.statics.STATUSES = STATUSES;
bookingSchema.statics.ACTIVE = ACTIVE;
module.exports = mongoose.model('Booking', bookingSchema);
