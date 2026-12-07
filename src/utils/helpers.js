const crypto = require('crypto');
const { tzOffset } = require('../config/env');

// Unambiguous characters only (no 0/O/1/I)
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function randomCode(len) {
  const bytes = crypto.randomBytes(len);
  return Array.from(bytes, (b) => ALPHABET[b % ALPHABET.length]).join('');
}
const generateTrackingId = () => `SHL-${randomCode(8)}`;
const generateReceiptNo = () => `RCT-${Date.now().toString(36).toUpperCase()}-${randomCode(4)}`;

const escapeRegex = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Constant-time string compare (for invite codes)
function safeEqual(a, b) {
  const ba = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  if (ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

// Convert a UTC date to the business timezone's { day, minutes } (day 0=Sun)
function localParts(date) {
  const shifted = new Date(date.getTime() + tzOffset * 60000);
  return { day: shifted.getUTCDay(), minutes: shifted.getUTCHours() * 60 + shifted.getUTCMinutes() };
}
const toMinutes = (hhmm) => {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
};

const money = (n) => Math.round(Number(n) * 100) / 100;

module.exports = { generateTrackingId, generateReceiptNo, escapeRegex, safeEqual, localParts, toMinutes, money };
