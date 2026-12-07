// Local / long-running server (Render, Railway, VPS...). Adds Socket.IO on top of the Express app.
const http = require('http');
const jwt = require('jsonwebtoken');
const { Server } = require('socket.io');
const { port, clientUrls, jwtSecret } = require('./config/env');
const connectDB = require('./config/db');
const User = require('./models/User');
const { setIO } = require('./utils/socket');
const app = require('./app');

const server = http.createServer(app);
const io = new Server(server, { cors: { origin: clientUrls, methods: ['GET', 'POST'] } });

// Every socket must present a valid JWT in the handshake.
io.use(async (socket, next) => {
  try {
    const payload = jwt.verify(socket.handshake.auth?.token || '', jwtSecret);
    const user = await User.findById(payload.id).select('role isActive');
    if (!user || !user.isActive) return next(new Error('Unauthorized'));
    socket.data.user = { id: String(user._id), role: user.role };
    next();
  } catch {
    next(new Error('Unauthorized'));
  }
});

io.on('connection', (socket) => {
  const { id, role } = socket.data.user;
  socket.join(`user:${id}`);            // private room: only this user receives these events
  if (role === 'admin') socket.join('role:admin');
});

setIO(io);

connectDB()
  .then(() => server.listen(port, () => console.log(`Sahulat API + Socket.IO running on http://localhost:${port}`)))
  .catch((err) => { console.error('Could not connect to MongoDB:', err.message); process.exit(1); });
