const path = require('path');
const fs = require('fs');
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
const { createRateLimiter } = require('./middleware/rateLimit');

// Load environment variables from server/.env
dotenv.config({ path: path.join(__dirname, '../.env') });

if (!process.env.JWT_SECRET) {
  console.warn('Warning: JWT_SECRET is not set in environment variables. Auth endpoints will reject tokens.');
}

// Connect to MongoDB once at startup
connectDB();

const app = express();
const server = http.createServer(app);
app.set('trust proxy', 1);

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

// CORS configuration
const allowedOrigins = (process.env.CLIENT_URL || '')
  .split(',')
  .map((o) => o.trim())
  .filter(Boolean);

if (process.env.VERCEL_URL) {
  allowedOrigins.push(`https://${process.env.VERCEL_URL}`);
}

app.use(
  cors({
    origin: (origin, callback) => {
      if (
        !origin ||
        process.env.NODE_ENV !== 'production' ||
        allowedOrigins.length === 0 ||
        allowedOrigins.includes(origin) ||
        (process.env.VERCEL && origin.endsWith('.vercel.app'))
      ) {
        return callback(null, true);
      }
      return callback(new Error('Not allowed by CORS'));
    },
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS', 'PATCH'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With'],
    credentials: true,
  })
);
app.options('*', cors());

// Body parser
app.use(express.json({ limit: '1mb' }));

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

// Root welcome / health route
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
const executeLimiter = createRateLimiter({
  windowMs: 5 * 60 * 1000,
  max: 30,
  message: 'Code execution rate limit exceeded. Please wait a few minutes.',
});
app.post('/api/execute', protect, executeLimiter, handleCodeExecution);

// Serve built frontend in production when client/dist exists
const clientDistPath = path.join(__dirname, '../../client/dist');
if (process.env.NODE_ENV === 'production' && fs.existsSync(path.join(clientDistPath, 'index.html'))) {
  app.use(express.static(clientDistPath, { maxAge: '7d' }));
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api')) return next();
    res.sendFile(path.join(clientDistPath, 'index.html'));
  });
}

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

const PORT = process.env.PORT || 5000;

if (require.main === module) {
  try {
    initSocketServer(server);
  } catch (err) {
    console.warn('Socket.IO initialization skipped or failed:', err.message);
  }

  server.listen(PORT, () => {
    console.log(`Server & Socket.IO running on port ${PORT}`);
  });

  const gracefulShutdown = async (signal) => {
    console.log(`${signal} received. Shutting down gracefully...`);
    server.close(async () => {
      try {
        await mongoose.connection.close();
      } catch {
        // ignore close errors
      }
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 10000).unref();
  };

  process.on('SIGINT', () => gracefulShutdown('SIGINT'));
  process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
}

module.exports = app;
