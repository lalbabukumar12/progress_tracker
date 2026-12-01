const { httpClient } = require('../utils/httpClient');
const { appCache, CACHE_TTL } = require('../utils/cache');

/**
 * Fetch Codeforces statistics for a user
 * @param {string} username - Codeforces username/handle
 * @param {Object} [options] - { forceRefresh?: boolean }
 * @returns {Promise<Object|null>} Normalized stats object or error object
 */
const getCodeforcesStats = async (username, options = {}) => {
  if (!username || typeof username !== 'string' || !username.trim()) {
    return null;
  }

  const handle = username.trim();
  const cacheKey = `profile:codeforces:${handle.toLowerCase()}`;
  if (!options.forceRefresh) {
    const cached = appCache.get(cacheKey);
    if (cached) return cached;
  }

  const infoUrl = `https://codeforces.com/api/user.info?handles=${encodeURIComponent(handle)}`;
  const ratingUrl = `https://codeforces.com/api/user.rating?handle=${encodeURIComponent(handle)}`;
  const statusUrl = `https://codeforces.com/api/user.status?handle=${encodeURIComponent(handle)}`;

  try {
    const [infoRes, ratingRes, statusRes] = await Promise.allSettled([
      httpClient.get(infoUrl),
      httpClient.get(ratingUrl),
      httpClient.get(statusUrl),
    ]);

    // Check rate-limiting (429) in settled promises
    if (
      (infoRes.status === 'rejected' && infoRes.reason?.response?.status === 429) ||
      (ratingRes.status === 'rejected' && ratingRes.reason?.response?.status === 429)
    ) {
      console.warn(`[Codeforces Service] Rate limit exceeded (429) for handle '${handle}'`);
      return { rateLimited: true, message: 'Codeforces API rate limit exceeded. Please wait a minute before retrying.' };
    }

    if (infoRes.status !== 'fulfilled' || infoRes.value.data?.status !== 'OK') {
      const errStatus = infoRes.reason?.response?.status;
      const errComment = infoRes.reason?.response?.data?.comment || infoRes.reason?.message;
      console.warn(`[Codeforces Service] Info fetch failed for '${handle}': HTTP ${errStatus || 'ERR'} - ${errComment}`);
      
      if (errComment && errComment.toLowerCase().includes('not found')) {
        return { notFound: true, message: `Codeforces handle '${handle}' not found` };
      }
      if (infoRes.reason?.code === 'ECONNABORTED' || infoRes.reason?.code === 'ETIMEDOUT') {
        return { error: true, message: `Connection to Codeforces timed out for handle '${handle}'` };
      }
      return null;
    }

    const userInfo = infoRes.value.data.result?.[0];
    if (!userInfo) {
      console.warn(`[Codeforces Service] Empty result array returned for '${handle}'`);
      return { notFound: true, message: `Codeforces handle '${handle}' not found` };
    }

    let ratingHistory = [];
    if (ratingRes.status === 'fulfilled' && ratingRes.value.data?.status === 'OK') {
      ratingHistory = (ratingRes.value.data.result || []).map((item) => ({
        contestId: item.contestId,
        contestName: item.contestName,
        rank: item.rank,
        ratingUpdateTimeSeconds: item.ratingUpdateTimeSeconds,
        oldRating: item.oldRating,
        newRating: item.newRating,
      }));
    }

    let problemsSolved = 0;
    const solvedSet = new Set();
    const recentQuestions = [];

    if (statusRes.status === 'fulfilled' && statusRes.value.data?.status === 'OK') {
      const submissions = statusRes.value.data.result || [];
      submissions.forEach((sub) => {
        if (sub.verdict === 'OK' && sub.problem) {
          const problemKey = `${sub.problem.contestId || ''}-${sub.problem.index || sub.problem.name || ''}`;
          if (!solvedSet.has(problemKey)) {
            solvedSet.add(problemKey);
            if (recentQuestions.length < 15) {
              recentQuestions.push({
                contestId: sub.problem.contestId,
                index: sub.problem.index,
                name: sub.problem.name,
                rating: sub.problem.rating || null,
                tags: sub.problem.tags || [],
                timestamp: sub.creationTimeSeconds,
                url: sub.problem.contestId
                  ? `https://codeforces.com/contest/${sub.problem.contestId}/problem/${sub.problem.index}`
                  : `https://codeforces.com/problemset/problem/${sub.problem.contestId}/${sub.problem.index}`,
              });
            }
          }
        }
      });
      problemsSolved = solvedSet.size;
    }

    const result = {
      rating: userInfo.rating || 0,
      rank: userInfo.rank || 'Unrated',
      maxRating: userInfo.maxRating || 0,
      problemsSolved,
      totalSolved: problemsSolved,
      recentQuestions,
      ratingHistory,
      username: handle,
    };
    appCache.set(cacheKey, result, CACHE_TTL.PROFILE_MS);
    return result;
  } catch (error) {
    if (error.response?.status === 429) {
      return { rateLimited: true, message: 'Codeforces API rate limit exceeded. Please wait a minute before retrying.' };
    }
    console.error(`[Codeforces Service] Error for handle '${username}':`, error.message);
    return null;
  }
};

module.exports = { getCodeforcesStats };

