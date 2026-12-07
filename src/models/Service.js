const mongoose = require('mongoose');

const serviceSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 100 },
    category: { type: String, enum: ['home', 'healthcare'], required: true, index: true },
    description: { type: String, default: '', maxlength: 500 },
    price: { type: Number, required: true, min: 1 },
    durationMinutes: { type: Number, required: true, min: 15, max: 720, default: 60 },
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true }
);

module.exports = mongoose.model('Service', serviceSchema);
