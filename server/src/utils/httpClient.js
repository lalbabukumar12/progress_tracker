const http = require('http');
const https = require('https');
const axios = require('axios');

const httpAgent = new http.Agent({ keepAlive: true, maxSockets: 50 });
const httpsAgent = new https.Agent({ keepAlive: true, maxSockets: 50 });

const httpClient = axios.create({
  timeout: 6000,
  httpAgent,
  httpsAgent,
});

// Retry once on network errors or 5xx responses
httpClient.interceptors.response.use(
  (response) => response,
  async (error) => {
    const config = error.config;
    if (!config || config.__retried) {
      return Promise.reject(error);
    }

    const status = error.response?.status;
    const isNetworkError = !error.response && error.code !== 'ERR_CANCELED';
    const isServerError = typeof status === 'number' && status >= 500 && status < 600;

    if (isNetworkError || isServerError) {
      config.__retried = true;
      return httpClient.request(config);
    }

    return Promise.reject(error);
  }
);

module.exports = { httpClient };
