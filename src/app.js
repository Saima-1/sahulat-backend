const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const { clientUrls } = require('./config/env');
const connectDB = require('./config/db');
const routes = require('./routes');
const { apiLimiter } = require('./middleware/rateLimit');
const { notFound, errorHandler } = require('./middleware/error');

const app = express();
app.set('trust proxy', 1); // behind Vercel's proxy, so rate limiting sees real client IPs
app.use(helmet());
app.use(cors({
  origin: (origin, cb) => (!origin || clientUrls.includes(origin) ? cb(null, true) : cb(new Error('CORS: origin not allowed'))),
  exposedHeaders: ['Content-Disposition'],
}));
app.use(express.json({ limit: '100kb' }));

app.get('/', (_req, res) => res.json({ success: true, name: 'Sahulat API', docs: '/api/health' }));
app.get('/api/health', (_req, res) => res.json({ success: true, status: 'ok', time: new Date().toISOString() }));

// Make sure MongoDB is connected before any real API call (needed for serverless cold starts).
app.use('/api', apiLimiter, async (_req, _res, next) => {
  try { await connectDB(); next(); } catch (err) { console.error('MongoDB connection failed:', err.message); next(Object.assign(new Error('Database unavailable'), { status: 503, isOperational: true })); }
});
app.use('/api', routes);

app.use(notFound);
app.use(errorHandler);
module.exports = app;
