const mongoose = require('mongoose');

// Cache connection for serverless / persistent runtime
let cached = global.mongoose;

if (!cached) {
  cached = global.mongoose = { conn: null, promise: null, errorLogged: false };
}

const connectDB = async () => {
  // Return cached active connection if available
  if (cached.conn && mongoose.connection.readyState === 1) {
    return cached.conn;
  }

  // Reads ONLY process.env.MONGO_URI, with no hardcoded localhost fallback
  const uri = process.env.MONGO_URI;
  if (!uri) {
    if (!cached.errorLogged) {
      console.error(
        'MongoDB connection error: MONGO_URI is not defined in environment variables. Please check MONGO_URI in server/.env, Atlas Network Access, and credentials.'
      );
      cached.errorLogged = true;
    }
    return null;
  }

  // Return existing pending promise to prevent concurrent/repeated connection attempts
  if (cached.promise) {
    return cached.promise;
  }

  const opts = {
    serverSelectionTimeoutMS: 8000,
  };

  cached.promise = mongoose
    .connect(uri, opts)
    .then((mongooseInstance) => {
      console.log('MongoDB connected');
      cached.conn = mongooseInstance;
      cached.errorLogged = false;
      return mongooseInstance;
    })
    .catch((error) => {
      cached.promise = null;
      if (!cached.errorLogged) {
        console.error(
          `MongoDB connection failed: ${error.message}. Please check MONGO_URI in server/.env, Atlas Network Access (IP whitelist), and credentials.`
        );
        cached.errorLogged = true;
      }
      return null;
    });

  return cached.promise;
};

module.exports = connectDB;
