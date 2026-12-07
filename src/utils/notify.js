const Notification = require('../models/Notification');
const { emitToUser } = require('./socket');

// Saves a notification in MongoDB and pushes it live if the user is connected.
async function notify(userId, { type, title, message, booking }) {
  const n = await Notification.create({ user: userId, type, title, message, booking });
  emitToUser(userId, 'notification', n);
  return n;
}
module.exports = notify;
