const User = require('../models/User');

module.exports = async function bootstrapAdmin() {
  const password = process.env.ADMIN_BOOTSTRAP_PASSWORD;
  if (!password) return;
  if (password.length < 16 || Buffer.byteLength(password, 'utf8') > 72) {
    console.error('Admin bootstrap requires a password of at least 16 characters and at most 72 bytes.');
    return;
  }
  const existing = await User.findOne({ username: 'admin' });
  if (existing) {
    if (!existing.isAdmin) console.error('Admin bootstrap skipped because the username is already taken.');
    return;
  }
  try {
    await User.create({ username: 'admin', email: 'admin@progress-tracker.invalid', password, isAdmin: true });
    console.log('Admin account created.');
  } catch (err) {
    console.error('Admin bootstrap failed. Check username and email availability.');
  }
};
