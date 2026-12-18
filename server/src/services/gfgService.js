const { httpClient } = require('../utils/httpClient');
const { appCache, CACHE_TTL } = require('../utils/cache');
const { scrapeStructuredJson } = require('../utils/contextClient');

const GFG_PROFILE_SCHEMA = {
  type: 'object',
  properties: {
    codingScore: { type: ['number', 'null'] },
    problemsSolved: { type: ['number', 'null'] },
    instituteRank: { type: ['number', 'null'] },
  },
  required: ['codingScore', 'problemsSolved', 'instituteRank'],
};

/**
 * Fetch GeeksforGeeks statistics for a user using direct RSC parsing with parallel community API fallbacks
 * @param {string} username - GeeksforGeeks username
 * @param {Object} [options] - { forceRefresh?: boolean }
 * @returns {Promise<Object|null>} Normalized stats object { codingScore, problemsSolved, instituteRank, username } or null
 */
const getGfgStats = async (username, options = {}) => {
  if (!username || typeof username !== 'string' || !username.trim()) {
    return null;
  }

  const user = username.trim();
  const cacheKey = `profile:gfg:${user.toLowerCase()}`;
  if (!options.forceRefresh) {
    const cached = appCache.get(cacheKey);
    if (cached) return cached;
  }

  const directUrl = `https://www.geeksforgeeks.org/user/${encodeURIComponent(user)}/`;

  // Strategy 1: Direct GFG profile page scraping
  try {
    const response = await httpClient.get(directUrl, {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9',
        'Cache-Control': 'no-cache',
        Pragma: 'no-cache',
      },
    });

    const html = response.data;
    if (html && typeof html === 'string') {
      let score = null;
      let totalSolved = null;
      let rank = 0;
      let foundData = false;

      const nextDataMatch = html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
      if (nextDataMatch && nextDataMatch[1]) {
        try {
          const nextData = JSON.parse(nextDataMatch[1]);
          const pageProps = nextData?.props?.pageProps;
          const userInfo = pageProps?.userInfo || pageProps?.userProfileData || pageProps?.initialState?.userProfile;

          if (userInfo) {
            score = Number(userInfo.score || userInfo.codingScore || userInfo.total_score || userInfo.overall_coding_score) || 0;
            totalSolved = Number(userInfo.total_problems_solved || userInfo.problemsSolved || userInfo.totalSolved) || 0;
            rank = Number(userInfo.institute_rank || userInfo.instituteRank || userInfo.rank) || 0;
            foundData = true;
          }
        } catch {
          // ignore parse error
        }
      }

      if (!foundData) {
        const scoreMatch =
          html.match(/\\?"score\\?":\s*([0-9]+)/) ||
          html.match(/\\?"codingScore\\?":\s*([0-9]+)/) ||
          html.match(/\\?"total_score\\?":\s*([0-9]+)/) ||
          html.match(/Coding Score[^0-9]*([0-9]+)/i) ||
          html.match(/score_card_value[^>]*>([0-9]+)/i);
        if (scoreMatch) score = parseInt(scoreMatch[1], 10);

        const solvedMatch =
          html.match(/\\?"total_problems_solved\\?":\s*([0-9]+)/) ||
          html.match(/\\?"totalProblemsSolved\\?":\s*([0-9]+)/) ||
          html.match(/\\?"problemsSolved\\?":\s*([0-9]+)/) ||
          html.match(/\\?"totalSolved\\?":\s*([0-9]+)/) ||
          html.match(/Problem[s]? Solved[^0-9]*([0-9]+)/i) ||
          html.match(/total_problems_solved[^0-9]*([0-9]+)/i);
        if (solvedMatch) totalSolved = parseInt(solvedMatch[1], 10);

        const rankMatch =
          html.match(/\\?"institute_rank\\?":\s*\\?"?([0-9]+)?\\?"?/) ||
          html.match(/\\?"instituteRank\\?":\s*\\?"?([0-9]+)?\\?"?/) ||
          html.match(/Institute Rank[^0-9]*([0-9]+)/i);
        if (rankMatch && rankMatch[1]) rank = parseInt(rankMatch[1], 10);

        if (score !== null || totalSolved !== null) foundData = true;
      }

      if (foundData) {
        const result = {
          codingScore: Number(score) || 0,
          problemsSolved: Number(totalSolved) || 0,
          instituteRank: Number(rank) || 0,
          username: user,
        };
        appCache.set(cacheKey, result, CACHE_TTL.PROFILE_MS);
        return result;
      }
    }
  } catch (error) {
    console.warn(`[GFG Service] Direct fetch failed for '${user}': ${error.message}`);
  }

  // Strategy 2: Context.dev structured JSON extraction (handles JS-rendered profiles)
  const extracted = await scrapeStructuredJson({
    url: directUrl,
    schema: GFG_PROFILE_SCHEMA,
    instructions:
      'Extract codingScore (overall coding score), problemsSolved (total problems solved), and instituteRank (institute rank number) from this GeeksforGeeks user profile. Return null for any field not visible on the page.',
  });

  if (extracted && (extracted.codingScore !== null || extracted.problemsSolved !== null)) {
    const result = {
      codingScore: Number(extracted.codingScore) || 0,
      problemsSolved: Number(extracted.problemsSolved) || 0,
      instituteRank: Number(extracted.instituteRank) || 0,
      username: user,
    };
    appCache.set(cacheKey, result, CACHE_TTL.PROFILE_MS);
    return result;
  }

  // Strategy 3: Run community API fallbacks in parallel and take the first valid result
  const encodedUser = encodeURIComponent(user);
  const fallbackFetchers = [
    async () => {
      const res = await httpClient.get(`https://gfg-stats.tashif.codes/${encodedUser}`);
      if (res.data?.status === 'success' && res.data.data) {
        const d = res.data.data;
        return {
          codingScore: Number(d.codingScore || d.score || d.totalScore) || 0,
          problemsSolved: Number(res.data.totalProblemsSolved || d.totalSolved || d.problemsSolved) || 0,
          instituteRank: Number(d.instituteRank || d.rank) || 0,
          username: user,
        };
      }
      throw new Error('Invalid Tashif GFG response');
    },
    async () => {
      const res = await httpClient.get(`https://geeks-for-geeks-api.vercel.app/${encodedUser}`);
      if (res.data && !res.data.error && (res.data.totalProblemsSolved !== undefined || res.data.codingScore !== undefined)) {
        return {
          codingScore: Number(res.data.codingScore || res.data.score) || 0,
          problemsSolved: Number(res.data.totalProblemsSolved || res.data.problemsSolved) || 0,
          instituteRank: Number(res.data.instituteRank || res.data.rank) || 0,
          username: user,
        };
      }
      throw new Error('Invalid arnoob16 GFG response');
    },
    async () => {
      const res = await httpClient.get(`https://geeks-for-geeks-stats-api.vercel.app/?raw=y&userName=${encodedUser}`);
      if (res.data && !res.data.error && (res.data.totalProblemsSolved !== undefined || res.data.codingScore !== undefined)) {
        return {
          codingScore: Number(res.data.codingScore || res.data.score) || 0,
          problemsSolved: Number(res.data.totalProblemsSolved || res.data.problemsSolved) || 0,
          instituteRank: Number(res.data.instituteRank || res.data.rank) || 0,
          username: user,
        };
      }
      throw new Error('Invalid napiyo GFG response');
    },
  ];

  try {
    const result = await Promise.any(fallbackFetchers.map((fn) => fn()));
    appCache.set(cacheKey, result, CACHE_TTL.PROFILE_MS);
    return result;
  } catch {
    console.warn(`[GFG Service] All fetch strategies failed for GeeksforGeeks user '${user}'`);
    return null;
  }
};

module.exports = { getGfgStats };
