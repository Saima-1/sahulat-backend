// Inserts starter services (no users, no credentials). Run once: npm run seed:services
require('../src/config/env');
const mongoose = require('mongoose');
const connectDB = require('../src/config/db');
const Service = require('../src/models/Service');

const SERVICES = [
  { name: 'AC Service & Repair', category: 'home', price: 2500, durationMinutes: 90, description: 'Cleaning, gas check and repair of split and window ACs.' },
  { name: 'Home Deep Cleaning', category: 'home', price: 6000, durationMinutes: 240, description: 'Full-home deep clean including kitchen and bathrooms.' },
  { name: 'Electrician Visit', category: 'home', price: 1200, durationMinutes: 60, description: 'Wiring, switches, fans and fault finding.' },
  { name: 'Plumber Visit', category: 'home', price: 1200, durationMinutes: 60, description: 'Leaks, taps, geysers and drainage.' },
  { name: 'Doctor Home Visit', category: 'healthcare', price: 3000, durationMinutes: 45, description: 'General physician consultation at your home.' },
  { name: 'Nurse Care (per visit)', category: 'healthcare', price: 2000, durationMinutes: 60, description: 'Injections, dressings, vitals and elderly care.' },
  { name: 'Physiotherapy Session', category: 'healthcare', price: 2500, durationMinutes: 60, description: 'One-on-one physiotherapy session at home.' },
  { name: 'Lab Sample Collection', category: 'healthcare', price: 800, durationMinutes: 30, description: 'Blood and urine sample collection at home.' },
];

(async () => {
  await connectDB();
  for (const s of SERVICES) await Service.updateOne({ name: s.name }, { $setOnInsert: s }, { upsert: true });
  console.log(`Seeded ${SERVICES.length} services (existing ones untouched).`);
  await mongoose.disconnect();
})().catch((e) => { console.error(e); process.exit(1); });
