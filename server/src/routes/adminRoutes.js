const express = require('express');
const mongoose = require('mongoose');
const User = require('../models/User');
const Student = require('../models/Student');
const MonthlyRecord = require('../models/MonthlyRecord');
const StatsSnapshot = require('../models/StatsSnapshot');
const ChatMessage = require('../models/ChatMessage');
const { protect } = require('../middleware/authMiddleware');

const router = express.Router();
function disconnectUser(req, id) {
  const io = require('../socket').getSocketServer();
  if (!io) return;
  for (const socket of io.sockets.sockets.values()) {
    if (String(socket.user?._id) === String(id)) socket.disconnect(true);
  }
}
router.use((req, res, next) => { res.set('Cache-Control', 'private, no-store'); next(); });
router.use(protect, (req, res, next) => {
  if (!req.user.isAdmin) return res.status(403).json({ message: 'Admin access required' });
  next();
});

router.get('/users', async (req, res, next) => {
  try {
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = 50;
    const [users, total] = await Promise.all([
      User.find().select('username email isAdmin disabled createdAt').sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
      User.countDocuments(),
    ]);
    const students = await Student.find({ userId: { $in: users.map(u => u._id) } }).select('userId dob').lean();
    const byUser = new Map(students.map(s => [String(s.userId), s]));
    res.json({ users: users.map(u => ({ ...u, disabled: !!u.disabled, dob: byUser.get(String(u._id))?.dob || null })), total, page, pages: Math.max(1, Math.ceil(total / limit)) });
  } catch (err) { next(err); }
});

router.patch('/users/:id', async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ message: 'Invalid user ID' });
    const { disabled, dob } = req.body;
    if (Object.keys(req.body).some(k => !['disabled', 'dob'].includes(k)) ||
        (disabled === undefined && dob === undefined) ||
        (disabled !== undefined && typeof disabled !== 'boolean')) {
      return res.status(400).json({ message: 'Provide a valid disabled status or date of birth' });
    }
    if (dob !== undefined && dob !== null) {
      if (typeof dob !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(dob)) return res.status(400).json({ message: 'Use YYYY-MM-DD for date of birth' });
      const date = new Date(dob);
      if (isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== dob || date >= new Date()) return res.status(400).json({ message: 'Date of birth must be a valid past date' });
    }
    const user = await User.findById(req.params.id);
    if (!user) return res.status(404).json({ message: 'User not found' });
    if (user.isAdmin) return res.status(403).json({ message: 'Admin accounts are protected' });
    if (dob !== undefined) {
      const student = await Student.findOne({ userId: user._id });
      if (!student) return res.status(404).json({ message: 'Student profile not found' });
      student.dob = dob;
      await student.save();
    }
    if (disabled !== undefined && user.disabled !== disabled) {
      user.disabled = disabled;
      user.tokenVersion = (user.tokenVersion || 0) + 1;
      await user.save();
      if (disabled) disconnectUser(req, user._id);
    }
    res.json({ message: 'User updated' });
  } catch (err) { next(err); }
});

router.delete('/users/:id', async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ message: 'Invalid user ID' });
    const user = await User.findOneAndDelete({ _id: req.params.id, isAdmin: { $ne: true } });
    if (!user) return res.status(404).json({ message: 'User not found or protected' });
    disconnectUser(req, user._id);
    const student = await Student.findOne({ userId: user._id });
    const cleanup = [ChatMessage.deleteMany({ senderId: user._id })];
    if (student) {
      cleanup.push(StatsSnapshot.deleteMany({ studentId: student._id }), MonthlyRecord.deleteMany({ studentId: student._id }));
      await Promise.all(cleanup);
      await Student.deleteOne({ _id: student._id });
    } else { await Promise.all(cleanup); }
    res.json({ message: 'User deleted' });
  } catch (err) { next(err); }
});

router.delete('/chat', async (req, res, next) => {
  try {
    const result = await ChatMessage.deleteMany({ room: 'general' });
    require('../socket').getSocketServer()?.to('general').emit('chat_cleared', { room: 'general' });
    res.json({ message: 'General chat cleared', deleted: result.deletedCount });
  } catch (err) { next(err); }
});

router.delete('/chat/:id', async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ message: 'Invalid message ID' });
    const message = await ChatMessage.findOneAndDelete({ _id: req.params.id, room: 'general' });
    if (!message) return res.status(404).json({ message: 'Message not found' });
    require('../socket').getSocketServer()?.to('general').emit('chat_deleted', { id: String(message._id) });
    res.json({ message: 'Message deleted' });
  } catch (err) { next(err); }
});

module.exports = router;
