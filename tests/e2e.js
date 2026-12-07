const { spawn } = require('child_process');
// End-to-end test. Needs a throw-away MongoDB: TEST_MONGODB_URI=mongodb://127.0.0.1:27017 npm run test:e2e
// Uses dummy Cloudinary values (URL signing is local) and a fresh database per run. Never point it at production data.
const path = require('path').resolve(__dirname, '..');
const BASE = process.env.TEST_MONGODB_URI;
if (!BASE) { console.error('Set TEST_MONGODB_URI (e.g. mongodb://127.0.0.1:27017)'); process.exit(1); }
const env = { ...process.env, MONGODB_URI: BASE.replace(/\/$/, '') + '/sahulat_test_' + Date.now(), JWT_SECRET: require('crypto').randomBytes(32).toString('hex'), ADMIN_INVITE_CODE: 'invite-test-code-123', PORT: '5056', CLIENT_URL: 'http://localhost:5173', NODE_ENV: 'development', CLOUDINARY_CLOUD_NAME: 'testcloud', CLOUDINARY_API_KEY: '123456', CLOUDINARY_API_SECRET: 'test-secret-not-real' };
Object.assign(process.env, env);
const srv = spawn('node', ['src/server.js'], { cwd: path, env, stdio: 'inherit' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0;
const ok = (name, cond, extra) => { if (cond) { pass++; console.log('  ✓', name); } else { fail++; console.log('  ✗ FAIL', name, extra ?? ''); } };
const B = 'http://127.0.0.1:5056/api';
const call = async (m, p, token, body, headers = {}) => {
  const r = await fetch(B + p, { method: m, headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }), ...headers }, body: body ? JSON.stringify(body) : undefined });
  const ct = r.headers.get('content-type') || '';
  return { s: r.status, ct, j: ct.includes('json') ? await r.json() : await r.text() };
};
(async () => {
  await sleep(2500);
  const mongoose = require(path + '/node_modules/mongoose');
  await mongoose.connect(env.MONGODB_URI);
  const User = require(path + '/src/models/User'); const Profile = require(path + '/src/models/ProviderProfile'); const bcrypt = require(path + '/node_modules/bcryptjs');
  const { io } = require(path + '/node_modules/socket.io-client');

  console.log('AUTH');
  let r = await call('POST', '/auth/register', null, { name: 'Weak', email: 'w@x.com', phone: '+923001234567', password: 'short' });
  ok('weak password rejected (422)', r.s === 422, r.j.message);
  r = await call('POST', '/auth/register', null, { name: 'Bad Admin', email: 'ba@x.com', phone: '+923001234567', password: 'Passw0rdX', role: 'admin', inviteCode: 'wrong' });
  ok('admin with wrong invite code rejected (403)', r.s === 403);
  r = await call('POST', '/auth/register', null, { name: 'Prov NoDocs', email: 'pn@x.com', phone: '+923001234567', password: 'Passw0rdX', role: 'provider', categories: 'home', serviceAreas: 'clifton' });
  ok('provider without documents rejected (422)', r.s === 422, r.j.message);
  r = await call('POST', '/auth/register', null, { name: 'Admin One', email: 'admin@x.com', phone: '+923001234567', password: 'Passw0rdX', role: 'admin', inviteCode: 'invite-test-code-123' });
  ok('admin with correct invite code created', r.s === 201 && r.j.user.role === 'admin' && !r.j.user.password); const admin = r.j.token;
  const reg = async (n) => (await call('POST', '/auth/register', null, { name: n, email: `${n.toLowerCase().replace(' ', '')}@x.com`, phone: '+923001234567', password: 'Passw0rdX' }));
  const c1 = (await reg('Cust One')).j; const c2 = (await reg('Cust Two')).j;
  ok('customers registered', !!c1.token && !!c2.token);
  r = await call('POST', '/auth/register', null, { name: 'Dup', email: 'custone@x.com', phone: '+923001234567', password: 'Passw0rdX' });
  ok('duplicate email rejected (409)', r.s === 409);
  r = await call('POST', '/auth/login', null, { email: 'custone@x.com', password: 'wrong-pass1' });
  ok('wrong password rejected (401)', r.s === 401);
  r = await call('GET', '/auth/me'); ok('/auth/me needs token (401)', r.s === 401);
  r = await call('GET', '/admin/stats', c1.token); ok('customer blocked from admin API (403)', r.s === 403);

  console.log('PROVIDER APPLICATION (documents inserted directly; Cloudinary not reachable here)');
  const mk = async (name, email) => { const u = await User.create({ name, email, phone: '+923001234567', password: await bcrypt.hash('Passw0rdX', 4), role: 'provider' });
    const p = await Profile.create({ user: u._id, categories: ['home'], serviceAreas: ['clifton'], experienceYears: 5, documents: [{ label: 'cnic.jpg', publicId: 'sahulat/provider-docs/x', resourceType: 'image', format: 'jpg' }] }); return { u, p }; };
  const P = await mk('Pro Fixer', 'pro@x.com');
  r = await call('POST', '/auth/login', null, { email: 'pro@x.com', password: 'Passw0rdX' }); const prov = r.j.token;
  r = await call('GET', '/providers?category=home&area=clifton'); ok('pending provider NOT listed to customers', r.j.providers.length === 0);
  r = await call('GET', '/admin/providers?status=pending', admin); ok('admin sees pending application with signed doc URL', r.j.providers.length === 1 && /^https:\/\/res\.cloudinary\.com/.test(r.j.providers[0].documents[0].url), JSON.stringify(r.j).slice(0, 200));
  r = await call('PATCH', `/admin/providers/${P.p._id}/review`, admin, { decision: 'rejected' }); ok('rejection requires a reason (422)', r.s === 422);
  r = await call('PATCH', `/admin/providers/${P.p._id}/review`, admin, { decision: 'approved' }); ok('admin approves, verified badge set', r.s === 200 && r.j.profile.verified === true && r.j.profile.status === 'approved');
  r = await call('GET', '/providers?category=home&area=Clifton'); ok('approved provider now listed (case-insensitive area)', r.j.providers.length === 1 && r.j.providers[0].verified);
  r = await call('GET', '/notifications', prov); ok('provider got MongoDB notification about approval', r.j.unread >= 1);

  console.log('SERVICES + AVAILABILITY');
  r = await call('POST', '/admin/services', admin, { name: 'AC Service', category: 'home', price: 2000, durationMinutes: 60, description: 'x' }); ok('admin creates service', r.s === 201); const svc = r.j.service;
  r = await call('POST', '/admin/services', c1.token, { name: 'Hack', category: 'home', price: 1, durationMinutes: 60 }); ok('customer cannot create service (403)', r.s === 403);
  r = await call('PUT', '/provider/availability', prov, { weekly: [0, 1, 2, 3, 4, 5, 6].map((day) => ({ day, start: '09:00', end: '17:00' })), timeOff: [] }); ok('provider saves weekly hours', r.s === 200 && r.j.weekly.length === 7);

  console.log('SOCKET.IO');
  const bad = io('http://127.0.0.1:5056', { auth: { token: 'nope' }, reconnection: false });
  await new Promise((res) => { bad.on('connect_error', (e) => { ok('socket without valid JWT rejected', e.message === 'Unauthorized'); res(); }); bad.on('connect', () => { ok('socket without valid JWT rejected', false); res(); }); });
  const sp = io('http://127.0.0.1:5056', { auth: { token: prov } }); const got = [];
  await new Promise((res) => sp.on('connect', res)); ok('socket with valid JWT connects', sp.connected);
  sp.on('notification', (n) => got.push(['notification', n.type])); sp.on('booking:updated', (b) => got.push(['booking:updated', b.status]));
  const sa = io('http://127.0.0.1:5056', { auth: { token: admin } }); const adminEv = []; await new Promise((res) => sa.on('connect', res)); sa.on('booking:created', () => adminEv.push('created'));

  console.log('BOOKING');
  const d = new Date(); const at = (days, h) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + days, h - 5, 0)).toISOString(); // h = Pakistan local hour
  const body = (t, extra = {}) => ({ serviceId: svc._id, providerId: String(P.u._id), scheduledStart: t, area: 'Clifton', address: '12 Sea View Road, Karachi', ...extra });
  r = await call('POST', '/bookings', c1.token, body(new Date(Date.now() + 60000).toISOString())); ok('booking in the past/too soon rejected (422)', r.s === 422);
  r = await call('POST', '/bookings', c1.token, body(at(2, 22))); ok('booking outside working hours rejected (409)', r.s === 409, r.j.message);
  r = await call('POST', '/bookings', c1.token, body(at(2, 10), { area: 'Gulshan' })); ok('area the provider does not serve rejected (422)', r.s === 422);
  r = await call('POST', '/bookings', c1.token, body(at(2, 10))); ok('customer books provider (201), tracking id SHL-xxxxxxxx', r.s === 201 && /^SHL-[A-Z0-9]{8}$/.test(r.j.booking.trackingId) && r.j.booking.status === 'pending' && r.j.booking.statusHistory.length === 1, JSON.stringify(r.j)); const bk = r.j.booking;
  r = await call('POST', '/bookings', c2.token, body(at(2, 10))); ok('same slot double-booking blocked (409)', r.s === 409, r.j.message);
  r = await call('POST', '/bookings', c2.token, body(new Date(new Date(at(2, 10)).getTime() + 30 * 60000).toISOString())); ok('overlapping slot (10:30) blocked (409)', r.s === 409);
  const [rr1, rr2] = await Promise.all([call('POST', '/bookings', c1.token, body(at(3, 12))), call('POST', '/bookings', c2.token, body(at(3, 12)))]);
  ok('two simultaneous requests for one slot: exactly one wins', [rr1.s, rr2.s].sort().join() === '201,409', `${rr1.s},${rr2.s}`);
  await call('PATCH', `/bookings/${(rr1.s === 201 ? rr1 : rr2).j.booking._id}/status`, (rr1.s === 201 ? c1 : c2).token, { status: 'cancelled' });
  await sleep(300);
  ok('provider received live socket alert + admin live event', got.some((g) => g[0] === 'notification') && adminEv.length >= 1, JSON.stringify(got));

  r = await call('GET', `/public/track/${bk.trackingId}`); ok('public tracking works without login and hides personal data', r.s === 200 && !JSON.stringify(r.j).includes('Sea View') && !('price' in r.j.booking) && r.j.booking.history.length === 1);
  r = await call('GET', '/public/track/SHL-AAAAAAAA'); ok('unknown tracking id -> 404', r.s === 404);
  r = await call('GET', `/bookings/${bk._id}`, c2.token); ok("other customer cannot read someone else's booking (404)", r.s === 404);
  r = await call('PATCH', `/bookings/${bk._id}/status`, c2.token, { status: 'cancelled' }); ok("other customer cannot cancel it (404)", r.s === 404);
  r = await call('PATCH', `/bookings/${bk._id}/status`, c1.token, { status: 'completed' }); ok('customer cannot complete a booking (409)', r.s === 409);

  console.log('PAYMENTS + STATUS FLOW');
  const K = 'idem-key-pay-0001';
  r = await call('POST', `/bookings/${bk._id}/pay`, c1.token, null, { 'Idempotency-Key': K }); ok('cannot pay before provider accepts (409)', r.s === 409);
  r = await call('PATCH', `/bookings/${bk._id}/status`, prov, { status: 'in_progress' }); ok('provider cannot skip pending -> in_progress (409)', r.s === 409);
  r = await call('PATCH', `/bookings/${bk._id}/status`, prov, { status: 'accepted' }); ok('provider accepts', r.s === 200 && r.j.booking.status === 'accepted');
  r = await call('POST', `/bookings/${bk._id}/pay`, c1.token, null, { 'Idempotency-Key': 'idem-key-nofunds-1' }); ok('payment without funds -> 402, wallet unchanged', r.s === 402);
  r = await call('POST', `/bookings/${bk._id}/pay`, c1.token); ok('payment without Idempotency-Key -> 400', r.s === 400);
  r = await call('POST', '/wallet/topup', c1.token, { amount: 5000 }, { 'Idempotency-Key': 'topup-key-0001' }); ok('wallet top-up 5000', r.s === 201 && r.j.balance === 5000);
  r = await call('POST', '/wallet/topup', c1.token, { amount: 5000 }, { 'Idempotency-Key': 'topup-key-0001' }); ok('top-up replay with same key does NOT double-credit', r.j.replayed === true && r.j.balance === 5000, JSON.stringify(r.j));
  r = await call('PATCH', `/bookings/${bk._id}/status`, prov, { status: 'in_progress' }); ok('provider cannot start before payment (409)', r.s === 409);
  const [p1, p2] = await Promise.all([call('POST', `/bookings/${bk._id}/pay`, c1.token, null, { 'Idempotency-Key': K }), call('POST', `/bookings/${bk._id}/pay`, c1.token, null, { 'Idempotency-Key': K })]);
  ok('double-click payment (same key, parallel): charged once', [p1, p2].filter((x) => x.s === 200 && !x.j.replayed).length >= 1 && [p1, p2].every((x) => [200, 409].includes(x.s)), `${p1.s}/${p2.s}`);
  r = await call('POST', `/bookings/${bk._id}/pay`, c1.token, null, { 'Idempotency-Key': K }); ok('later replay returns same receipt', r.s === 200 && r.j.replayed && /^RCT-/.test(r.j.receiptNumber), JSON.stringify(r.j));
  r = await call('GET', '/wallet', c1.token); ok('customer wallet debited exactly once (3000 left)', r.j.balance === 3000, r.j.balance);
  r = await call('POST', `/bookings/${bk._id}/pay`, c1.token, null, { 'Idempotency-Key': 'another-new-key-1' }); ok('paying an already-paid booking with new key -> 409', r.s === 409);
  r = await call('GET', `/bookings/${bk._id}/receipt`, c1.token); ok('receipt JSON available', r.s === 200 && r.j.receipt.amount === 2000);
  r = await call('GET', `/bookings/${bk._id}/receipt.pdf`, c1.token); ok('receipt PDF generated', r.ct.includes('application/pdf') && r.j.startsWith('%PDF'));
  r = await call('GET', `/bookings/${bk._id}/receipt`, c2.token); ok("other customer cannot read receipt (404)", r.s === 404);
  r = await call('PATCH', `/bookings/${bk._id}/status`, prov, { status: 'in_progress' }); ok('provider starts job after payment', r.s === 200);
  r = await call('PATCH', `/bookings/${bk._id}/status`, c1.token, { status: 'cancelled' }); ok('customer cannot cancel in-progress job (409)', r.s === 409);
  r = await call('PATCH', `/bookings/${bk._id}/status`, prov, { status: 'completed' }); ok('provider completes; fee = 10%', r.s === 200 && r.j.booking.platformFee === 200);
  r = await call('GET', '/wallet', prov); ok('provider earned 1800 (price minus 10% fee)', r.j.balance === 1800, r.j.balance);
  r = await call('GET', `/bookings/${bk._id}`, c1.token); ok('status history permanent: 4 entries in order', r.j.booking.statusHistory.map((h) => h.status).join() === 'pending,accepted,in_progress,completed', r.j.booking.statusHistory.map((h) => h.status).join());
  await sleep(300); ok('socket delivered live booking updates to provider', got.some((g) => g[0] === 'booking:updated'));

  console.log('REVIEWS');
  r = await call('POST', `/bookings/${bk._id}/review`, c2.token, { rating: 5 }); ok('other customer cannot review (404)', r.s === 404);
  r = await call('POST', `/bookings/${bk._id}/review`, c1.token, { rating: 4, comment: 'Great' }); ok('customer reviews completed booking', r.s === 201);
  r = await call('POST', `/bookings/${bk._id}/review`, c1.token, { rating: 1 }); ok('second review blocked (409)', r.s === 409);
  r = await call('GET', '/providers?category=home&area=clifton'); ok('rating aggregated onto provider (4.0, 1 review)', r.j.providers[0].ratingAvg === 4 && r.j.providers[0].ratingCount === 1);

  console.log('CANCEL + REFUND');
  r = await call('POST', '/bookings', c1.token, body(at(4, 11))); const b2 = r.j.booking;
  await call('PATCH', `/bookings/${b2._id}/status`, prov, { status: 'accepted' });
  r = await call('POST', `/bookings/${b2._id}/pay`, c1.token, null, { 'Idempotency-Key': 'refund-test-key-1' }); ok('second booking paid', r.s === 200);
  r = await call('PATCH', `/bookings/${b2._id}/status`, c1.token, { status: 'cancelled' }); ok('customer cancels paid booking', r.s === 200);
  r = await call('GET', '/wallet', c1.token); ok('refund restored balance to 3000', r.j.balance === 3000, r.j.balance);
  r = await call('POST', '/bookings', c2.token, body(at(4, 11))); ok('cancelled slot becomes bookable again', r.s === 201, r.j.message);

  console.log('ADMIN');
  r = await call('GET', '/admin/stats', admin); const s = r.j.stats;
  ok('stats: revenue 200, completed 1, 6 status keys', s.platformRevenue === 200 && s.statusCounts.completed === 1 && Object.keys(s.statusCounts).length === 6 && s.byCategory.length === 1, JSON.stringify(s));
  r = await call('GET', '/admin/bookings?status=completed&q=ac&area=clif', admin); ok('admin search + filters', r.j.total === 1);
  r = await call('GET', '/admin/reports/bookings.csv?status=completed', admin); ok('CSV export', r.ct.includes('text/csv') && r.j.includes(bk.trackingId));
  r = await call('GET', '/admin/reports/bookings.pdf', admin); ok('PDF export', r.ct.includes('application/pdf') && r.j.startsWith('%PDF'));
  r = await call('PATCH', `/admin/users/${c2.user._id}/active`, admin, { isActive: false }); r = await call('GET', '/auth/me', c2.token); ok('disabled user is locked out immediately (401)', r.s === 401);
  r = await call('GET', '/bookings', prov); ok('provider only sees own jobs', r.j.bookings.length >= 1 && r.j.bookings.every((b) => b.provider._id === String(P.u._id)));
  r = await fetch(B + '/auth/me', { headers: { origin: 'https://evil.example', authorization: 'Bearer x' } }); ok('CORS blocks unknown origin', r.status === 403);

  console.log(`\nRESULT: ${pass} passed, ${fail} failed`);
  sp.close(); sa.close(); srv.kill(); process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('TEST CRASH', e); srv.kill(); process.exit(2); });
