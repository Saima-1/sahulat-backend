// Vercel serverless entry. Vercel runs the exported Express app as a function.
// NOTE: Vercel functions cannot hold WebSocket connections, so Socket.IO runs only in src/server.js.
const app = require('../src/app');
module.exports = app;
