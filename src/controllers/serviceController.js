const Service = require('../models/Service');
const ApiError = require('../utils/ApiError');
const asyncHandler = require('../utils/asyncHandler');

exports.list = asyncHandler(async (req, res) => {
  const filter = { isActive: true };
  if (req.query.category) filter.category = req.query.category;
  res.json({ success: true, services: await Service.find(filter).sort({ category: 1, name: 1 }) });
});

// ----- Admin -----
exports.listAll = asyncHandler(async (_req, res) => {
  res.json({ success: true, services: await Service.find().sort({ category: 1, name: 1 }) });
});

exports.create = asyncHandler(async (req, res) => {
  const { name, category, description, price, durationMinutes } = req.body;
  const service = await Service.create({ name, category, description, price, durationMinutes });
  res.status(201).json({ success: true, service });
});

exports.update = asyncHandler(async (req, res) => {
  const allowed = ['name', 'category', 'description', 'price', 'durationMinutes', 'isActive'];
  const updates = {};
  allowed.forEach((k) => { if (req.body[k] !== undefined) updates[k] = req.body[k]; });
  const service = await Service.findByIdAndUpdate(req.params.id, updates, { new: true, runValidators: true });
  if (!service) throw new ApiError(404, 'Service not found');
  res.json({ success: true, service });
});
