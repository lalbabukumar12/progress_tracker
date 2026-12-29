/**
 * Dynamic API Base URL Configuration
 * In local development, defaults to http://localhost:5000
 * In production, uses VITE_API_BASE_URL if set, or the Render backend URL
 */
export const API_BASE_URL = (
  import.meta.env.VITE_API_BASE_URL ||
  import.meta.env.VITE_API_URL ||
  (import.meta.env.PROD ? 'https://progress-tracker-patc.onrender.com' : 'http://localhost:5000')
).replace(/\/+$/, '');

export default API_BASE_URL;
