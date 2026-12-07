const router = require('express').Router();
const { body, param, query } = require('express-validator');
const validate = require('../middleware/validate');
const { protect, authorize } = require('../middleware/auth');
const { upload } = require('../middleware/upload');
const { authLimiter, publicLimiter } = require('../middleware/rateLimit');

const auth = require('../controllers/authController');
const services = require('../controllers/serviceController');
const providers = require('../controllers/providerController');
const bookings = require('../controllers/bookingController');
const reviews = require('../controllers/reviewController');
const wallet = require('../controllers/walletController');
const notifications = require('../controllers/notificationController');
const pub = require('../controllers/publicController');
const admin = require('../controllers/adminController');

const mongoId = (name = 'id') => param(name).isMongoId().withMessage('Invalid id');
const CATEGORIES = ['home', 'healthcare'];

// ---------- Auth ----------
router.post('/auth/register', authLimiter, upload.array('documents', 3), [
  body('name').trim().isLength({ min: 2, max: 80 }).withMessage('Name must be 2-80 characters'),
  body('email').trim().isEmail().withMessage('Enter a valid email').normalizeEmail(),
  body('phone').trim().matches(/^[+\d][\d\s-]{6,17}$/).withMessage('Enter a valid phone number'),
  body('password').isLength({ min: 8, max: 72 }).withMessage('Password must be 8-72 characters')
    .matches(/[A-Za-z]/).withMessage('Password needs a letter').matches(/\d/).withMessage('Password needs a number'),
  body('role').optional().isIn(['customer', 'provider', 'admin']).withMessage('Invalid role'),
  body('categories').if(body('role').equals('provider')).custom((v) => (Array.isArray(v) ? v : String(v || '').split(',')).map((s) => s.trim()).filter(Boolean).every((c) => CATEGORIES.includes(c)) && !!v).withMessage('Choose home and/or healthcare'),
  body('serviceAreas').if(body('role').equals('provider')).trim().notEmpty().withMessage('Enter at least one service area'),
], validate, auth.register);
router.post('/auth/login', authLimiter, [
  body('email').trim().isEmail().withMessage('Enter a valid email').normalizeEmail(),
  body('password').notEmpty().withMessage('Password is required'),
], validate, auth.login);
router.get('/auth/me', protect, auth.me);

// ---------- Catalogue ----------
router.get('/services', services.list);
router.get('/providers', [query('category').optional().isIn(CATEGORIES)], validate, providers.listApproved);
router.get('/providers/:id/availability', [mongoId()], validate, providers.publicAvailability);
router.get('/providers/:id/reviews', [mongoId()], validate, reviews.forProvider);

// ---------- Public tracking ----------
router.get('/public/track/:trackingId', publicLimiter, [param('trackingId').matches(/^SHL-[A-Z0-9]{8}$/i).withMessage('Invalid tracking ID')], validate, pub.track);

// Everything below needs a logged-in user
router.use(protect);

// ---------- Bookings ----------
router.post('/bookings', authorize('customer'), [
  body('serviceId').isMongoId().withMessage('Choose a service'),
  body('providerId').isMongoId().withMessage('Choose a provider'),
  body('scheduledStart').isISO8601().withMessage('Choose a valid date and time'),
  body('area').trim().isLength({ min: 2, max: 60 }).withMessage('Enter your area'),
  body('address').trim().isLength({ min: 5, max: 300 }).withMessage('Enter your full address'),
  body('notes').optional().isLength({ max: 500 }).withMessage('Notes are too long'),
], validate, bookings.create);
router.get('/bookings', authorize('customer', 'provider'), bookings.listMine);
router.get('/bookings/:id', [mongoId()], validate, bookings.getOne);
router.patch('/bookings/:id/status', [mongoId(), body('status').isIn(['accepted', 'in_progress', 'completed', 'cancelled', 'rejected']).withMessage('Invalid status'), body('note').optional().isLength({ max: 300 })], validate, bookings.updateStatus);
router.post('/bookings/:id/pay', authorize('customer'), [mongoId()], validate, bookings.pay);
router.get('/bookings/:id/receipt', [mongoId()], validate, bookings.receipt);
router.get('/bookings/:id/receipt.pdf', [mongoId()], validate, bookings.receiptPdf);
router.post('/bookings/:id/review', authorize('customer'), [mongoId(), body('rating').isInt({ min: 1, max: 5 }).withMessage('Rating must be 1-5').toInt(), body('comment').optional().isLength({ max: 500 })], validate, reviews.create);
router.get('/bookings/:id/review', [mongoId()], validate, reviews.forBooking);

// ---------- Wallet ----------
router.get('/wallet', wallet.getWallet);
router.post('/wallet/topup', authorize('customer'), [body('amount').isFloat({ min: 100, max: 100000 }).withMessage('Amount must be between 100 and 100,000').toFloat()], validate, wallet.topUp);

// ---------- Notifications ----------
router.get('/notifications', notifications.list);
router.patch('/notifications/read-all', notifications.markAllRead);
router.patch('/notifications/:id/read', [mongoId()], validate, notifications.markRead);

// ---------- Provider calendar ----------
router.get('/provider/availability', authorize('provider'), providers.getMyAvailability);
router.put('/provider/availability', authorize('provider'), [
  body('weekly').isArray({ max: 21 }),
  body('weekly.*.day').isInt({ min: 0, max: 6 }),
  body('weekly.*.start').matches(/^([01]\d|2[0-3]):[0-5]\d$/).withMessage('Use HH:mm times'),
  body('weekly.*.end').matches(/^([01]\d|2[0-3]):[0-5]\d$/).withMessage('Use HH:mm times'),
  body('timeOff').optional().isArray({ max: 50 }),
  body('timeOff.*.start').isISO8601(), body('timeOff.*.end').isISO8601(),
], validate, providers.saveMyAvailability);

// ---------- Admin ----------
const adminOnly = [authorize('admin')];
const serviceRules = [
  body('name').trim().isLength({ min: 2, max: 100 }).withMessage('Service name is required'),
  body('category').isIn(CATEGORIES).withMessage('Category must be home or healthcare'),
  body('price').isFloat({ min: 1 }).withMessage('Price must be at least 1'),
  body('durationMinutes').isInt({ min: 15, max: 720 }).withMessage('Duration must be 15-720 minutes'),
];
router.get('/admin/stats', adminOnly, admin.stats);
router.get('/admin/bookings', adminOnly, admin.listBookings);
router.get('/admin/reports/bookings.csv', adminOnly, admin.exportCsv);
router.get('/admin/reports/bookings.pdf', adminOnly, admin.exportPdf);
router.get('/admin/users', adminOnly, admin.listUsers);
router.patch('/admin/users/:id/active', adminOnly, [mongoId(), body('isActive').isBoolean()], validate, admin.setUserActive);
router.get('/admin/providers', adminOnly, admin.listProviders);
router.patch('/admin/providers/:id/review', adminOnly, [mongoId(), body('decision').isIn(['approved', 'rejected']).withMessage('Decision must be approved or rejected'), body('reason').optional().isLength({ max: 300 })], validate, admin.reviewProvider);
router.get('/admin/services', adminOnly, services.listAll);
router.post('/admin/services', adminOnly, serviceRules, validate, services.create);
router.patch('/admin/services/:id', adminOnly, [mongoId()], validate, services.update);

module.exports = router;
