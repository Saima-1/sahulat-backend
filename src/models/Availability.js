const mongoose = require('mongoose');

const availabilitySchema = new mongoose.Schema(
  {
    provider: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
    // Working hours per weekday in HH:mm (day 0 = Sunday). Empty = available any time.
    weekly: [
      {
        _id: false,
        day: { type: Number, min: 0, max: 6, required: true },
        start: { type: String, match: /^([01]\d|2[0-3]):[0-5]\d$/, required: true },
        end: { type: String, match: /^([01]\d|2[0-3]):[0-5]\d$/, required: true },
      },
    ],
    // Days off / blocked periods (UTC instants)
    timeOff: [{ start: { type: Date, required: true }, end: { type: Date, required: true }, reason: { type: String, maxlength: 100 } }],
  },
  { timestamps: true }
);

module.exports = mongoose.model('Availability', availabilitySchema);
