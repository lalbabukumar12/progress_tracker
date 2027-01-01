const jwt = require('jsonwebtoken');
const User = require('../models/User');
const Student = require('../models/Student');

// Helper to generate JWT Token
const generateToken = (user) => {
  if (!process.env.JWT_SECRET) {
    throw new Error('JWT_SECRET is not configured in environment variables');
  }
  return jwt.sign(
    { id: user._id, v: user.tokenVersion || 0 },
    process.env.JWT_SECRET,
    { expiresIn: '30d' }
  );
};

// @desc    Register a new user
// @route   POST /api/auth/register
// @access  Public
const registerUser = async (req, res) => {
  try {
    const { username, email, password } = req.body;

    if (!username || !email || !password) {
      return res.status(400).json({ message: 'Username, email, and password are required' });
    }

    if ([username, email].some(value => typeof value !== 'string') || typeof password !== 'string') return res.status(400).json({ message: 'Invalid account details' });
    if ([username, email].some(value => value.trim().toLowerCase() === 'admin')) return res.status(400).json({ message: 'Username is reserved' });

    if (password.length < 6) {
      return res.status(400).json({ message: 'Password must be at least 6 characters' });
    }

    // Check if user already exists
    const userExists = await User.findOne({
      $or: [{ email: email.toLowerCase() }, { username: username.toLowerCase() }],
    });

    if (userExists) {
      return res.status(400).json({ message: 'User with this email or username already exists' });
    }

    // Create user
    const user = await User.create({
      username,
      email,
      password,
    });

    if (user) {
      // Automatically create a Student document tied to this user
      const generatedRoll = `ROLL-${user._id.toString().slice(-6).toUpperCase()}`;
      let rollNumber = generatedRoll;
      const existingRoll = await Student.findOne({ rollNumber });
      if (existingRoll) {
        rollNumber = `ROLL-${Date.now().toString().slice(-6)}`;
      }

      await Student.create({
        userId: user._id,
        name: user.username,
        rollNumber,
        dob: null,
        college: '',
        branch: '',
        section: '',
        leetcodeUsername: '',
        codeforcesUsername: '',
        githubUsername: '',
        gfgUsername: '',
        codechefUsername: '',
        problemsSolved: 0,
      });

      const token = generateToken(user);
      res.status(201).json({
        token,
        user: {
          id: user._id,
          username: user.username,
          email: user.email,
          isAdmin: !!user.isAdmin,
        },
      });
    } else {
      res.status(400).json({ message: 'Invalid user data' });
    }
  } catch (error) {
    res.status(500).json({ message: error.message || 'Server error during registration' });
  }
};

// @desc    Authenticate user & get token
// @route   POST /api/auth/login
// @access  Public
const loginUser = async (req, res) => {
  try {
    const { email, username, password } = req.body;

    if ((!email && !username) || !password) {
      return res.status(400).json({ message: 'Please provide email/username and password' });
    }

    const identifier = (email || username || '').toLowerCase();

    // Find user by email or username
    const user = await User.findOne({
      $or: [{ email: identifier }, { username: identifier }],
    });

    if (user && !user.disabled && (await user.matchPassword(password))) {
      const token = generateToken(user);
      res.status(200).json({
        token,
        user: {
          id: user._id,
          username: user.username,
          email: user.email,
          isAdmin: !!user.isAdmin,
        },
      });
    } else {
      res.status(401).json({ message: 'Invalid email/username or password' });
    }
  } catch (error) {
    res.status(500).json({ message: error.message || 'Server error during login' });
  }
};

module.exports = {
  registerUser,
  loginUser,
};
