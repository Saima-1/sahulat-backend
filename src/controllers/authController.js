const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const User = require('../models/User');
const ProviderProfile = require('../models/ProviderProfile');
const ApiError = require('../utils/ApiError');
const asyncHandler = require('../utils/asyncHandler');
const { safeEqual } = require('../utils/helpers');
const { uploadToCloudinary } = require('../middleware/upload');
const { jwtSecret, jwtExpiresIn, adminInviteCode } = require('../config/env');
const { emitToRole } = require('../utils/socket');

const signToken = (user) => jwt.sign({ id: user._id, role: user.role }, jwtSecret, { expiresIn: jwtExpiresIn });
const toList = (v) => (Array.isArray(v) ? v : String(v || '').split(',')).map((s) => s.trim().toLowerCase()).filter(Boolean);

exports.register = asyncHandler(async (req, res) => {
  const { name, email, phone, password, role = 'customer', inviteCode } = req.body;

  // Admin accounts can only be created with the secret invite code from the server environment.
  if (role === 'admin' && !(inviteCode && safeEqual(inviteCode, adminInviteCode))) {
    throw new ApiError(403, 'Invalid admin invite code');
  }
  if (role === 'provider' && (!req.files || req.files.length === 0)) {
    throw new ApiError(422, 'Please upload at least one verification document (CNIC, licence or certificate)');
  }

  if (await User.exists({ email: email.toLowerCase() })) throw new ApiError(409, 'Email is already registered');

  // Upload documents first so we never create a provider without proof.
  let documents = [];
  if (role === 'provider') {
    const results = await Promise.all(req.files.map((f) => uploadToCloudinary(f, 'sahulat/provider-docs')));
    documents = results.map((r, i) => ({ label: req.files[i].originalname, publicId: r.public_id, resourceType: r.resource_type, format: r.format }));
  }

  const hashed = await bcrypt.hash(password, 12);
  const user = await User.create({ name, email, phone, password: hashed, role });

  if (role === 'provider') {
    const categories = toList(req.body.categories);
    await ProviderProfile.create({
      user: user._id,
      categories,
      serviceAreas: toList(req.body.serviceAreas),
      experienceYears: Number(req.body.experienceYears) || 0,
      bio: req.body.bio || '',
      documents,
    });
    emitToRole('admin', 'provider:applied', { name: user.name });
  }

  res.status(201).json({ success: true, token: signToken(user), user });
});

exports.login = asyncHandler(async (req, res) => {
  const { email, password } = req.body;
  const user = await User.findOne({ email: email.toLowerCase() }).select('+password');
  // Same message for unknown email and wrong password to avoid account enumeration.
  const ok = user && (await bcrypt.compare(password, user.password));
  if (!ok) throw new ApiError(401, 'Incorrect email or password');
  if (!user.isActive) throw new ApiError(403, 'This account has been disabled');
  res.json({ success: true, token: signToken(user), user });
});

exports.me = asyncHandler(async (req, res) => {
  const profile = req.user.role === 'provider' ? await ProviderProfile.findOne({ user: req.user._id }).select('-documents') : null;
  res.json({ success: true, user: req.user, profile });
});
