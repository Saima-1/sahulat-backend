const { validationResult } = require('express-validator');
const ApiError = require('../utils/ApiError');

// Put after express-validator chains; turns failures into a clean 422.
module.exports = (req, _res, next) => {
  const errors = validationResult(req);
  if (errors.isEmpty()) return next();
  const details = errors.array().map((e) => ({ field: e.path, message: e.msg }));
  next(new ApiError(422, details[0].message, details));
};
