const { httpClient } = require('../utils/httpClient');
const { appCache, CACHE_TTL } = require('../utils/cache');

/**
 * Fetch LeetCode statistics and contest ranking for a user via GraphQL
 * @param {string} username - LeetCode username
 * @param {Object} [options] - { forceRefresh?: boolean }
 * @returns {Promise<Object|null>} Normalized stats object or error object
 */
const getLeetcodeStats = async (username, options = {}) => {
  if (!username || typeof username !== 'string' || !username.trim()) {
    return null;
  }

  const user = username.trim();
  const cacheKey = `profile:leetcode:${user.toLowerCase()}`;
  if (!options.forceRefresh) {
    const cached = appCache.get(cacheKey);
    if (cached) return cached;
  }

  const profileQuery = {
    query: `
      query getUserProfile($username: String!) {
        matchedUser(username: $username) {
          username
          profile {
            ranking
            reputation
          }
          submitStats: submitStatsGlobal {
            acSubmissionNum {
              difficulty
              count
              submissions
            }
          }
        }
        recentAcSubmissionList(username: $username, limit: 15) {
          id
          title
          titleSlug
          timestamp
        }
      }
    `,
    variables: { username: user },
  };

  const contestQuery = {
    query: `
      query userContestRankingInfo($username: String!) {
        userContestRanking(username: $username) {
          rating
          globalRanking
          attendedContestsCount
          topPercentage
        }
      }
    `,
    variables: { username: user },
  };

  const axiosConfig = {
    headers: {
      'Content-Type': 'application/json',
      Referer: 'https://leetcode.com',
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
    },
  };

  try {
    const [profileResult, contestResult] = await Promise.allSettled([
      httpClient.post('https://leetcode.com/graphql', profileQuery, axiosConfig),
      httpClient.post('https://leetcode.com/graphql', contestQuery, axiosConfig),
    ]);

    if (profileResult.status === 'rejected') {
      const err = profileResult.reason;
      if (err.response?.status === 429) {
        console.warn(`[LeetCode Service] Rate limit exceeded (429) for user '${user}'`);
        return { rateLimited: true, message: 'LeetCode API rate limit exceeded. Please wait a minute before retrying.' };
      }
      console.error(
        `[LeetCode Service] Profile query failed for user '${user}': HTTP ${err.response?.status || 'ERR'} - ${err.message}`
      );
      return null;
    }

    const data = profileResult.value.data?.data;
    if (!data || !data.matchedUser) {
      console.warn(`[LeetCode Service] User '${user}' not found on LeetCode (matchedUser: null)`);
      return { notFound: true, message: `LeetCode user '${user}' not found` };
    }

    const matchedUser = data.matchedUser;
    const acSubmissions = matchedUser.submitStats?.acSubmissionNum || [];

    const totalItem = acSubmissions.find((item) => item.difficulty === 'All');
    const easyItem = acSubmissions.find((item) => item.difficulty === 'Easy');
    const mediumItem = acSubmissions.find((item) => item.difficulty === 'Medium');
    const hardItem = acSubmissions.find((item) => item.difficulty === 'Hard');

    const recentQuestions = (data.recentAcSubmissionList || []).map((q) => ({
      id: q.id,
      title: q.title,
      titleSlug: q.titleSlug,
      timestamp: q.timestamp,
      url: `https://leetcode.com/problems/${q.titleSlug}/`,
    }));

    // Process contest data from parallel query
    let contestRating = null;
    let contestGlobalRank = null;
    let contestsAttended = 0;
    let contestTopPercentage = null;

    if (contestResult.status === 'fulfilled' && contestResult.value.data?.data) {
      const contestData = contestResult.value.data.data.userContestRanking;
      if (contestData) {
        contestRating = contestData.rating != null ? Math.round(contestData.rating) : null;
        contestGlobalRank = contestData.globalRanking != null ? contestData.globalRanking : null;
        contestsAttended = contestData.attendedContestsCount != null ? contestData.attendedContestsCount : 0;
        contestTopPercentage = contestData.topPercentage != null ? contestData.topPercentage : null;
      }
    } else if (contestResult.status === 'rejected') {
      console.warn(`[LeetCode Service] Contest query failed for '${user}': ${contestResult.reason?.message}`);
    }

    const result = {
      totalSolved: totalItem ? totalItem.count : 0,
      easySolved: easyItem ? easyItem.count : 0,
      mediumSolved: mediumItem ? mediumItem.count : 0,
      hardSolved: hardItem ? hardItem.count : 0,
      ranking: matchedUser.profile?.ranking || 0,
      contestRating,
      contestGlobalRank,
      contestsAttended,
      contestTopPercentage,
      recentQuestions,
      username: user,
    };
    appCache.set(cacheKey, result, CACHE_TTL.PROFILE_MS);
    return result;
  } catch (error) {
    if (error.response?.status === 429) {
      console.warn(`[LeetCode Service] Rate limit exceeded (429) for user '${user}'`);
      return { rateLimited: true, message: 'LeetCode API rate limit exceeded. Please wait a minute before retrying.' };
    }
    console.error(`[LeetCode Service] Error for user '${user}': HTTP ${error.response?.status || 'ERR'} - ${error.message}`);
    return null;
  }
};

module.exports = { getLeetcodeStats };

