const { isProd } = require('../config/env');

const notFound = (req, _res, next) => {
  const err = new Error(`Route not found: ${req.method} ${req.originalUrl}`);
  err.status = 404;
  err.isOperational = true;
  next(err);
};

// Never leaks stack traces or internals in production.
// eslint-disable-next-line no-unused-vars
const errorHandler = (err, _req, res, _next) => {
  let status = err.status || 500;
  let message = err.isOperational ? err.message : 'Something went wrong on our side';

  if (err.name === 'ValidationError') { status = 422; message = Object.values(err.errors)[0].message; }
  else if (err.name === 'CastError') { status = 400; message = 'Invalid identifier'; }
 else if (err.code === 11000) { status = 409; const f = Object.keys(err.keyPattern || {})[0]; message = f ? `That ${f} already exists (duplicate in database)` : 'That value already exists'; }
  else if (err.name === 'MulterError') { status = 400; message = err.code === 'LIMIT_FILE_SIZE' ? 'File is too large (max 4 MB)' : err.message; }
  else if (err.message && err.message.startsWith('CORS')) { status = 403; message = 'Origin not allowed'; }

  if (status >= 500) console.error(err);
  res.status(status).json({ success: false, message, ...(err.details && { errors: err.details }), ...(!isProd && status >= 500 && { stack: err.stack }) });
};

module.exports = { notFound, errorHandler };
