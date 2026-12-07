// Holds the Socket.IO instance. It is null on Vercel (serverless), so emits become no-ops there.
let io = null;
const setIO = (instance) => { io = instance; };
const emitToUser = (userId, event, payload) => { if (io) io.to(`user:${userId}`).emit(event, payload); };
const emitToRole = (role, event, payload) => { if (io) io.to(`role:${role}`).emit(event, payload); };
module.exports = { setIO, emitToUser, emitToRole };
