const User = require('../models/User');
const Transaction = require('../models/Transaction');
const ApiError = require('../utils/ApiError');
const asyncHandler = require('../utils/asyncHandler');

exports.getWallet = asyncHandler(async (req, res) => {
  const transactions = await Transaction.find({ user: req.user._id, status: 'success' }).sort({ createdAt: -1 }).limit(50);
  res.json({ success: true, balance: req.user.walletBalance, transactions });
});

// SIMULATED top-up: no real money moves. Idempotent via the Idempotency-Key header.
exports.topUp = asyncHandler(async (req, res) => {
  const key = req.headers['idempotency-key'];
  if (!key || key.length < 8 || key.length > 100) throw new ApiError(400, 'Idempotency-Key header (8-100 chars) is required');
  const amount = Number(req.body.amount);

  const existing = await Transaction.findOne({ user: req.user._id, idempotencyKey: key });
  if (existing) return res.json({ success: true, replayed: true, balance: existing.balanceAfter });

  let tx;
  try {
    tx = await Transaction.create({ user: req.user._id, type: 'topup', amount, idempotencyKey: key });
  } catch (err) {
    if (err.code === 11000) {
      const again = await Transaction.findOne({ user: req.user._id, idempotencyKey: key });
      return res.json({ success: true, replayed: true, balance: again?.balanceAfter });
    }
    throw err;
  }
  const user = await User.findByIdAndUpdate(req.user._id, { $inc: { walletBalance: amount } }, { new: true });
  tx.status = 'success'; tx.balanceAfter = user.walletBalance; await tx.save();
  res.status(201).json({ success: true, balance: user.walletBalance });
});
