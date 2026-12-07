const mongoose = require('mongoose');

const documentSchema = new mongoose.Schema(
  {
    label: String,
    publicId: { type: String, required: true },
    resourceType: { type: String, default: 'image' },
    format: String,
  },
  { _id: false }
);

const providerProfileSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
    categories: [{ type: String, enum: ['home', 'healthcare'] }],
    serviceAreas: [{ type: String, trim: true, lowercase: true }],
    experienceYears: { type: Number, default: 0, min: 0, max: 60 },
    bio: { type: String, maxlength: 600, default: '' },
    documents: [documentSchema],
    status: { type: String, enum: ['pending', 'approved', 'rejected'], default: 'pending', index: true },
    rejectionReason: String,
    reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    reviewedAt: Date,
    verified: { type: Boolean, default: false }, // the public "verified" badge, set on approval
    ratingAvg: { type: Number, default: 0 },
    ratingCount: { type: Number, default: 0 },
  },
  { timestamps: true }
);

module.exports = mongoose.model('ProviderProfile', providerProfileSchema);
