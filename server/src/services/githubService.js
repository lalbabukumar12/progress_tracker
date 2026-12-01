const { httpClient } = require('../utils/httpClient');
const { appCache, CACHE_TTL } = require('../utils/cache');

/**
 * Fetch GitHub statistics for a user
 * @param {string} username - GitHub username
 * @param {Object} [options] - { forceRefresh?: boolean }
 * @returns {Promise<Object|null>} Normalized stats object or error object
 */
const getGithubStats = async (username, options = {}) => {
  if (!username || typeof username !== 'string' || !username.trim()) {
    return null;
  }

  const user = username.trim();
  const cacheKey = `profile:github:${user.toLowerCase()}`;
  if (!options.forceRefresh) {
    const cached = appCache.get(cacheKey);
    if (cached) return cached;
  }

  const headers = {
    'User-Agent': 'Progress-Tracker-App',
    Accept: 'application/vnd.github.v3+json',
  };

  if (process.env.GITHUB_TOKEN && process.env.GITHUB_TOKEN.trim()) {
    headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN.trim()}`;
  }

  try {
    const [userRes, reposRes] = await Promise.allSettled([
      httpClient.get(`https://api.github.com/users/${encodeURIComponent(user)}`, { headers }),
      httpClient.get(`https://api.github.com/users/${encodeURIComponent(user)}/repos?per_page=100&sort=updated`, {
        headers,
      }),
    ]);

    if (
      (userRes.status === 'rejected' && (userRes.reason?.response?.status === 429 || userRes.reason?.response?.status === 403)) ||
      (reposRes.status === 'rejected' && (reposRes.reason?.response?.status === 429 || reposRes.reason?.response?.status === 403))
    ) {
      console.warn(`[GitHub Service] API rate limit exceeded (403/429) for user '${user}'`);
      return {
        rateLimited: true,
        message: 'GitHub API rate limit exceeded. Please wait a minute or configure GITHUB_TOKEN in server/.env.',
      };
    }

    if (userRes.status !== 'fulfilled') {
      const errStatus = userRes.reason?.response?.status;
      console.warn(`[GitHub Service] User fetch failed for '${user}': HTTP ${errStatus || 'ERR'} - ${userRes.reason?.message}`);
      if (errStatus === 404) {
        return { notFound: true, message: `GitHub username '${user}' not found (404)` };
      }
      return null;
    }

    const userData = userRes.value.data;
    const reposData = reposRes.status === 'fulfilled' && Array.isArray(reposRes.value.data) ? reposRes.value.data : [];

    const topRepos = reposData
      .sort((a, b) => (b.stargazers_count || 0) - (a.stargazers_count || 0))
      .slice(0, 5)
      .map((repo) => ({
        name: repo.name,
        stars: repo.stargazers_count || 0,
        forks: repo.forks_count || 0,
        language: repo.language || 'Unknown',
        url: repo.html_url,
      }));

    const result = {
      repoCount: userData.public_repos || reposData.length,
      followers: userData.followers || 0,
      publicRepos: userData.public_repos || 0,
      topRepos,
      username: user,
    };
    appCache.set(cacheKey, result, CACHE_TTL.PROFILE_MS);
    return result;
  } catch (error) {
    if (error.response?.status === 429 || error.response?.status === 403) {
      return {
        rateLimited: true,
        message: 'GitHub API rate limit exceeded. Please wait a minute or configure GITHUB_TOKEN in server/.env.',
      };
    }
    console.error(`[GitHub Service] Error for user '${user}':`, error.message);
    return null;
  }
};

module.exports = { getGithubStats };

