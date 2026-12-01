const path = require('path');
const http = require('http');
const express = require('express');
const cors = require('cors');
const compression = require('compression');
const helmet = require('helmet');
const dotenv = require('dotenv');
const mongoose = require('mongoose');
const connectDB = require('./config/db');
const studentRoutes = require('./routes/studentRoutes');
const authRoutes = require('./routes/authRoutes');
const contestRoutes = require('./routes/contestRoutes');
const chatRoutes = require('./routes/chatRoutes');
const { initSocketServer } = require('./socket');
const { handleCodeExecution } = require('./controllers/executeController');
const { getMonthlyTopPerformers, getAllStudents } = require('./controllers/studentController');
const { protect } = require('./middleware/authMiddleware');

// Load environment variables from server/.env
dotenv.config({ path: path.join(__dirname, '../.env') });

// Connect to MongoDB once at startup
connectDB();

const app = express();
const server = http.createServer(app);

// Security & compression middleware
app.set('etag', 'weak');
app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));
app.use(compression());

// Cache-Control helper for public GET routes
const publicCache = (maxAgeSeconds = 60) => (req, res, next) => {
  if (req.method === 'GET') {
    if (req.path === '/me') {
      res.set('Cache-Control', 'private, no-store');
    } else if (req.query.force === 'true' || req.query.refresh === 'true') {
      res.set('Cache-Control', 'no-store');
    } else {
      res.set('Cache-Control', `public, max-age=${maxAgeSeconds}, stale-while-revalidate=${maxAgeSeconds * 5}`);
    }
  }
  next();
};

// CORS configuration (allow cross-origin API requests on Vercel)
app.use(
  cors({
    origin: '*',
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS', 'PATCH'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With'],
    credentials: true,
  })
);
app.options('*', cors());

// Body parser
app.use(express.json());

// Database connection check middleware for API calls
app.use('/api', async (req, res, next) => {
  // Allow read-only leaderboard endpoints to return empty list (200 OK) when database is not connected
  if (req.path === '/leaderboard' || req.path === '/students') {
    return next();
  }

  if (mongoose.connection.readyState !== 1) {
    await connectDB();
  }

  if (mongoose.connection.readyState !== 1) {
    return res.status(503).json({
      error: 'Service Unavailable',
      message: 'Database connection failed. Please check MONGO_URI, Atlas Network Access and credentials.',
    });
  }
  next();
});

// Root welcome / health route for Vercel
app.get('/', (req, res) => {
  res.status(200).json({
    status: 'OK',
    message: 'Progress Tracker Backend API is live',
    version: '1.0.0',
    timestamp: new Date().toISOString(),
  });
});

// Health Check Route
app.get('/api/health', (req, res) => {
  res.status(200).json({
    status: 'OK',
    message: 'Server is healthy and running',
    timestamp: new Date().toISOString(),
  });
});

// API Routes
app.use('/api/auth', authRoutes);
app.use('/api/students', publicCache(60), studentRoutes);
app.get('/api/leaderboard', publicCache(60), getAllStudents);
app.use('/api/contests', publicCache(300), contestRoutes);
app.use('/api/chat', chatRoutes);
app.get('/api/monthly-top-performers', publicCache(120), getMonthlyTopPerformers);
app.post('/api/execute', protect, handleCodeExecution);

// 404 handler for unknown routes
app.use((req, res) => {
  res.status(404).json({
    error: 'Not Found',
    message: `Route ${req.method} ${req.originalUrl} not found`,
  });
});

// Global error handler
app.use((err, req, res, next) => {
  console.error('Unhandled server error:', err);
  res.status(err.status || 500).json({
    error: 'Internal Server Error',
    message: err.message || 'An unexpected error occurred',
  });
});

// Initialize Socket.IO only for non-serverless long-running node processes
let io;
if (!process.env.VERCEL) {
  try {
    io = initSocketServer(server);
  } catch (err) {
    console.warn('Socket.IO initialization skipped or failed:', err.message);
  }
}

const PORT = process.env.PORT || 5000;

if (!process.env.VERCEL) {
  server.listen(PORT, () => {
    console.log(`Server & Socket.IO running on port ${PORT}`);
  });
}

module.exports = app;
