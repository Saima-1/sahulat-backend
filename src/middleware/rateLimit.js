const rateLimit = require('express-rate-limit');

const make = (windowMs, limit, message) =>
  rateLimit({ windowMs, limit, standardHeaders: true, legacyHeaders: false, message: { success: false, message } });

// Note: counters are per serverless instance on Vercel; use a shared store (e.g. Upstash) for strict global limits.
module.exports = {
  apiLimiter: make(15 * 60 * 1000, 600, 'Too many requests, please slow down'),
  authLimiter: make(15 * 60 * 1000, 30, 'Too many login attempts, try again later'),
  publicLimiter: make(60 * 1000, 30, 'Too many tracking requests, try again shortly'),
};
