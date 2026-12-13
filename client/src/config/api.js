/**
 * Dynamic API Base URL Configuration
 * In local development, defaults to http://localhost:5000
 * In production, uses VITE_API_BASE_URL if set, or same-origin ('') when served by Express
 */
export const API_BASE_URL = (
  import.meta.env.VITE_API_BASE_URL ||
  import.meta.env.VITE_API_URL ||
  (import.meta.env.PROD ? '' : 'http://localhost:5000')
).replace(/\/+$/, '');

export default API_BASE_URL;
