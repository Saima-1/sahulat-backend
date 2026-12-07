require('dotenv').config();

const required = ['MONGODB_URI', 'JWT_SECRET', 'ADMIN_INVITE_CODE', 'CLOUDINARY_CLOUD_NAME', 'CLOUDINARY_API_KEY', 'CLOUDINARY_API_SECRET'];
const missing = required.filter((k) => !process.env[k]);
if (missing.length) {
  // Fail loudly so a misconfigured deployment is obvious.
  throw new Error(`Missing required environment variables: ${missing.join(', ')}`);
}
if (process.env.JWT_SECRET.length < 32) {
  throw new Error('JWT_SECRET must be at least 32 characters long');
}

module.exports = {
  isProd: process.env.NODE_ENV === 'production',
  port: process.env.PORT || 5000,
  clientUrls: (process.env.CLIENT_URL || 'http://localhost:5173').split(',').map((s) => s.trim()),
  mongoUri: process.env.MONGODB_URI,
  jwtSecret: process.env.JWT_SECRET,
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || '7d',
  adminInviteCode: process.env.ADMIN_INVITE_CODE,
  feePercent: Number(process.env.PLATFORM_FEE_PERCENT || 10),
  tzOffset: Number(process.env.TZ_OFFSET_MINUTES || 300),
};
