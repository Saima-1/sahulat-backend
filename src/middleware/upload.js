const multer = require('multer');
const cloudinary = require('../config/cloudinary');
const ApiError = require('../utils/ApiError');

const ALLOWED = ['image/jpeg', 'image/png', 'application/pdf'];

// Files are held in memory (works on serverless) and streamed straight to Cloudinary.
// 4 MB limit keeps requests under Vercel's 4.5 MB body cap.
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 4 * 1024 * 1024, files: 3 },
  fileFilter: (_req, file, cb) =>
    ALLOWED.includes(file.mimetype) ? cb(null, true) : cb(new ApiError(400, 'Only JPG, PNG or PDF files are allowed')),
});

// Uploaded as "authenticated" so documents are NOT publicly reachable; admins view them through signed URLs.
const uploadToCloudinary = (file, folder) =>
  new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream(
      { folder, resource_type: 'auto', type: 'authenticated' },
      (err, result) => (err ? reject(err) : resolve(result))
    );
    stream.end(file.buffer);
  });

module.exports = { upload, uploadToCloudinary };
