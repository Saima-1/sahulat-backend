const mongoose = require('mongoose');

const transactionSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    type: { type: String, enum: ['topup', 'payment', 'earning', 'refund'], required: true },
    amount: { type: Number, required: true, min: 0.01 },
    status: { type: String, enum: ['pending', 'success', 'failed'], default: 'pending' },
    balanceAfter: Number,
    booking: { type: mongoose.Schema.Types.ObjectId, ref: 'Booking' },
    receiptNumber: String,
    idempotencyKey: String,
  },
  { timestamps: true }
);

// Same user + same key = same operation. The database enforces this, so retries can never double-charge.
transactionSchema.index(
  { user: 1, idempotencyKey: 1 },
  { unique: true, partialFilterExpression: { idempotencyKey: { $type: 'string' } } }
);

module.exports = mongoose.model('Transaction', transactionSchema);
