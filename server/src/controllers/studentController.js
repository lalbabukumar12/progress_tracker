const mongoose = require('mongoose');
const Student = require('../models/Student');
const StatsSnapshot = require('../models/StatsSnapshot');
const MonthlyRecord = require('../models/MonthlyRecord');
const { getCodeforcesStats } = require('../services/codeforcesService');
const { getGithubStats } = require('../services/githubService');
const { getLeetcodeStats } = require('../services/leetcodeService');
const { getGfgStats } = require('../services/gfgService');
const { getCodechefStats } = require('../services/codechefService');
const { computeCompositeScore } = require('../services/scoringService');
const { getDisplayName } = require('../utils/studentUtils');
const { appCache, CACHE_TTL } = require('../utils/cache');
const { createLimiter } = require('../utils/concurrency');

const PLATFORMS = ['leetcode', 'codeforces', 'github', 'gfg', 'codechef'];
const refreshLimiter = createLimiter(5);
const backgroundRefreshInFlight = new Set();

const fetchPlatformMap = async (student, { forceRefresh = false } = {}) => {
  const fetchers = [
    { platform: 'leetcode', username: student.leetcodeUsername, fn: getLeetcodeStats },
    { platform: 'codeforces', username: student.codeforcesUsername, fn: getCodeforcesStats },
    { platform: 'github', username: student.githubUsername, fn: getGithubStats },
    { platform: 'gfg', username: student.gfgUsername, fn: getGfgStats },
    { platform: 'codechef', username: student.codechefUsername, fn: getCodechefStats },
  ];

  const settled = await Promise.allSettled(
    fetchers.map(async ({ platform, username, fn }) => {
      if (!username || !username.trim()) {
        return { platform, status: 'skipped', data: null };
      }
      const data = await fn(username.trim(), { forceRefresh });
      if (!data || data.rateLimited || data.notFound || data.error) {
        const errorMsg = data?.message || `Couldn't verify ${platform} username right now`;
        throw new Error(errorMsg);
      }
      return { platform, status: 'fulfilled', data };
    })
  );

  return { fetchers, settled };
};

const getLatestSnapshotsMap = async (studentIds) => {
  if (!studentIds.length) return new Map();

  const rows = await StatsSnapshot.aggregate([
    { $match: { studentId: { $in: studentIds } } },
    { $sort: { fetchedAt: -1 } },
    {
      $group: {
        _id: { studentId: '$studentId', platform: '$platform' },
        data: { $first: '$data' },
        fetchedAt: { $first: '$fetchedAt' },
      },
    },
  ]);

  const map = new Map();
  for (const row of rows) {
    const sid = String(row._id.studentId);
    if (!map.has(sid)) {
      map.set(sid, { stats: {}, latestFetchedAt: 0 });
    }
    const entry = map.get(sid);
    entry.stats[row._id.platform] = row.data;
    const ts = row.fetchedAt ? new Date(row.fetchedAt).getTime() : 0;
    if (ts > entry.latestFetchedAt) {
      entry.latestFetchedAt = ts;
    }
  }
  return map;
};

const scheduleBackgroundRefresh = (students, snapshotsMap) => {
  const now = Date.now();
  const staleStudents = students.filter((s) => {
    const sid = String(s._id);
    if (backgroundRefreshInFlight.has(sid)) return false;
    const hasPlatform =
      s.leetcodeUsername || s.codeforcesUsername || s.githubUsername || s.gfgUsername || s.codechefUsername;
    if (!hasPlatform) return false;
    const entry = snapshotsMap.get(sid);
    return !entry || now - entry.latestFetchedAt > CACHE_TTL.PROFILE_MS;
  });

  if (staleStudents.length === 0) return;

  staleStudents.forEach((student) => {
    const sid = String(student._id);
    backgroundRefreshInFlight.add(sid);
    refreshLimiter(async () => {
      try {
        const { settled } = await fetchPlatformMap(student, { forceRefresh: false });
        const snapshotsToInsert = [];
        const statsObj = {};
        const updateFields = {};

        settled.forEach((res) => {
          if (res.status === 'fulfilled' && res.value.status === 'fulfilled') {
            const { platform, data } = res.value;
            statsObj[platform] = data;
            snapshotsToInsert.push({ studentId: student._id, platform, data });
            if (platform === 'leetcode') {
              updateFields.leetcodeContestRating = data.contestRating ?? null;
              updateFields.leetcodeContestGlobalRank = data.contestGlobalRank ?? null;
              updateFields.leetcodeContestsAttended = data.contestsAttended ?? 0;
              updateFields.leetcodeContestTopPercentage = data.contestTopPercentage ?? null;
            }
          }
        });

        if (snapshotsToInsert.length > 0) {
          await StatsSnapshot.insertMany(snapshotsToInsert);
          updateFields.compositeScore = computeCompositeScore(statsObj);
          await Student.updateOne({ _id: student._id }, { $set: updateFields });
          appCache.deleteByPrefix('leaderboard:');
        }
      } catch {
        // Background refresh errors are non-fatal
      } finally {
        backgroundRefreshInFlight.delete(sid);
      }
    });
  });
};

// @desc    Get all students with their latest stats snapshots (Excludes dob, adds disambiguated displayName)
// @route   GET /api/students OR GET /api/leaderboard
// @access  Public
const getAllStudents = async (req, res) => {
  try {
    if (mongoose.connection.readyState !== 1) {
      return res.status(200).json(req.query.page || req.query.limit ? { students: [], pagination: { page: 1, limit: 20, total: 0, totalPages: 0 } } : []);
    }

    const isPaginated = req.query.page !== undefined || req.query.limit !== undefined;
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 50));
    const force = req.query.force === 'true';

    const cacheKey = `leaderboard:${req.originalUrl}`;
    if (!force) {
      const cached = appCache.get(cacheKey);
      if (cached) {
        return res.status(200).json(cached);
      }
    }

    const filter = {};
    if (req.query.college && req.query.college !== 'ALL') {
      filter.college = req.query.college;
    }
    if (req.query.branch && req.query.branch !== 'ALL') {
      filter.branch = req.query.branch;
    }

    const [total, students] = await Promise.all([
      Student.countDocuments(filter),
      Student.find(filter)
        .select('-dob')
        .sort({ compositeScore: -1, createdAt: -1 })
        .skip(isPaginated ? (page - 1) * limit : 0)
        .limit(isPaginated ? limit : 200)
        .lean(),
    ]);

    if (!students || students.length === 0) {
      const emptyPayload = isPaginated
        ? { students: [], pagination: { page, limit, total, totalPages: Math.ceil(total / limit) } }
        : [];
      return res.status(200).json(emptyPayload);
    }

    const nameCounts = {};
    students.forEach((s) => {
      const nameKey = (s.name || '').trim().toLowerCase();
      nameCounts[nameKey] = (nameCounts[nameKey] || 0) + 1;
    });

    const studentIds = students.map((s) => s._id);
    const snapshotsMap = await getLatestSnapshotsMap(studentIds);

    const studentsWithStats = students.map((student) => {
      const nameKey = (student.name || '').trim().toLowerCase();
      const isDuplicateName = nameCounts[nameKey] > 1;
      const displayName = getDisplayName(student, isDuplicateName);

      const entry = snapshotsMap.get(String(student._id))?.stats || {};
      const stats = {
        leetcode: entry.leetcode || null,
        codeforces: entry.codeforces || null,
        github: entry.github || null,
        gfg: entry.gfg || null,
        codechef: entry.codechef || null,
      };

      const compositeScore = computeCompositeScore(stats);

      return {
        ...student,
        displayName,
        stats,
        compositeScore,
      };
    });

    // Trigger non-blocking background refresh for stale snapshots
    scheduleBackgroundRefresh(students, snapshotsMap);

    const payload = isPaginated
      ? {
          students: studentsWithStats,
          pagination: {
            page,
            limit,
            total,
            totalPages: Math.ceil(total / limit),
          },
        }
      : studentsWithStats;

    appCache.set(cacheKey, payload, CACHE_TTL.LEADERBOARD_MS);
    res.status(200).json(payload);
  } catch (error) {
    console.error('Error fetching students:', error.message);
    res.status(200).json(req.query.page || req.query.limit ? { students: [], pagination: { page: 1, limit: 20, total: 0, totalPages: 0 } } : []);
  }
};

// @desc    Get logged-in user's own student profile (INCLUDES dob, adds displayName)
// @route   GET /api/students/me
// @access  Private
const getMyStudentProfile = async (req, res) => {
  try {
    if (!req.user) {
      return res.status(401).json({ message: 'User not authenticated' });
    }

    let student = await Student.findOne({ userId: req.user._id });

    if (!student) {
      const generatedRoll = `ROLL-${req.user._id.toString().slice(-6).toUpperCase()}`;
      
      let rollNumber = generatedRoll;
      const existingRoll = await Student.findOne({ rollNumber });
      if (existingRoll) {
        rollNumber = `ROLL-${Date.now().toString().slice(-6)}`;
      }

      student = await Student.create({
        userId: req.user._id,
        name: req.user.username,
        rollNumber,
        dob: null,
        college: '',
        branch: '',
        section: '',
        leetcodeUsername: '',
        codeforcesUsername: '',
        githubUsername: '',
        gfgUsername: '',
        codechefUsername: '',
        problemsSolved: 0,
      });
    }

    const snapshotsMap = await getLatestSnapshotsMap([student._id]);
    const entry = snapshotsMap.get(String(student._id))?.stats || {};
    const stats = {
      leetcode: entry.leetcode || null,
      codeforces: entry.codeforces || null,
      github: entry.github || null,
      gfg: entry.gfg || null,
      codechef: entry.codechef || null,
    };

    const displayName = getDisplayName(student);
    const compositeScore = computeCompositeScore(stats);

    res.status(200).json({
      ...student.toObject(),
      displayName,
      stats,
      compositeScore,
    });
  } catch (error) {
    res.status(500).json({ message: error.message || 'Server error fetching user profile' });
  }
};

// @desc    Update logged-in user's own student profile
// @route   PUT /api/students/me
// @access  Private
const updateMyStudentProfile = async (req, res) => {
  try {
    if (!req.user) {
      return res.status(401).json({ message: 'User not authenticated' });
    }

    let student = await Student.findOne({ userId: req.user._id });
    if (!student) {
      return res.status(404).json({ message: 'Student profile not found for logged in user' });
    }

    const {
      name,
      college,
      branch,
      section,
      dob,
      leetcodeUsername,
      codeforcesUsername,
      githubUsername,
      gfgUsername,
      codechefUsername,
    } = req.body;

    // Validate DOB: must be a valid date in the past
    if (dob !== undefined && dob !== null && dob !== '') {
      const parsedDob = new Date(dob);
      if (isNaN(parsedDob.getTime()) || parsedDob >= new Date()) {
        return res.status(400).json({ message: 'Date of birth must be a valid past date' });
      }
      student.dob = parsedDob;
    }

    const needsRefresh = {
      leetcode: false,
      codeforces: false,
      github: false,
      gfg: false,
      codechef: false,
    };

    if (name !== undefined) student.name = typeof name === 'string' ? name.trim() : name;
    if (college !== undefined) student.college = typeof college === 'string' ? college.trim() : college;
    if (branch !== undefined) student.branch = typeof branch === 'string' ? branch.trim() : branch;
    if (section !== undefined) student.section = typeof section === 'string' ? section.trim() : section;

    // Detect username changes and mark needsRefresh
    if (leetcodeUsername !== undefined) {
      const trimmed = typeof leetcodeUsername === 'string' ? leetcodeUsername.trim() : '';
      if (trimmed !== (student.leetcodeUsername || '')) {
        student.leetcodeUsername = trimmed;
        needsRefresh.leetcode = true;
      }
    }

    if (codeforcesUsername !== undefined) {
      const trimmed = typeof codeforcesUsername === 'string' ? codeforcesUsername.trim() : '';
      if (trimmed !== (student.codeforcesUsername || '')) {
        student.codeforcesUsername = trimmed;
        needsRefresh.codeforces = true;
      }
    }

    if (githubUsername !== undefined) {
      const trimmed = typeof githubUsername === 'string' ? githubUsername.trim() : '';
      if (trimmed !== (student.githubUsername || '')) {
        student.githubUsername = trimmed;
        needsRefresh.github = true;
      }
    }

    if (gfgUsername !== undefined) {
      const trimmed = typeof gfgUsername === 'string' ? gfgUsername.trim() : '';
      if (trimmed !== (student.gfgUsername || '')) {
        student.gfgUsername = trimmed;
        needsRefresh.gfg = true;
      }
    }

    if (codechefUsername !== undefined) {
      const trimmed = typeof codechefUsername === 'string' ? codechefUsername.trim() : '';
      if (trimmed !== (student.codechefUsername || '')) {
        student.codechefUsername = trimmed;
        needsRefresh.codechef = true;
      }
    }

    // Do NOT allow editing of userId, _id, or compositeScore directly through this route
    const updatedStudent = await student.save();
    const displayName = getDisplayName(updatedStudent);

    res.status(200).json({
      ...updatedStudent.toObject(),
      displayName,
      needsRefresh,
    });
  } catch (error) {
    res.status(500).json({ message: error.message || 'Server error updating profile' });
  }
};

// @desc    Get student by ID with latest stats snapshots
// @route   GET /api/students/:id
// @access  Public
const getStudentById = async (req, res) => {
  try {
    const student = await Student.findById(req.params.id).select('-dob').lean();
    if (!student) {
      return res.status(404).json({ message: 'Student not found' });
    }

    const snapshotsMap = await getLatestSnapshotsMap([student._id]);
    const entry = snapshotsMap.get(String(student._id))?.stats || {};
    const stats = {
      leetcode: entry.leetcode || null,
      codeforces: entry.codeforces || null,
      github: entry.github || null,
      gfg: entry.gfg || null,
      codechef: entry.codechef || null,
    };

    const displayName = getDisplayName(student);
    const compositeScore = computeCompositeScore(stats);

    // Refresh stale stats in background without blocking response
    scheduleBackgroundRefresh([student], snapshotsMap);

    res.status(200).json({
      ...student,
      displayName,
      stats,
      compositeScore,
    });
  } catch (error) {
    if (error.kind === 'ObjectId') {
      return res.status(400).json({ message: 'Invalid student ID format' });
    }
    res.status(500).json({ message: error.message || 'Server error fetching student' });
  }
};




// @desc    Increment local practice problemsSolved counter for the logged-in student
// @route   PATCH /api/students/increment-solved
// @access  Private
const incrementProblemsSolved = async (req, res) => {
  try {
    if (!req.user) {
      return res.status(401).json({ message: 'User not authenticated' });
    }

    let student = await Student.findOne({ userId: req.user._id });

    if (!student) {
      const generatedRoll = `ROLL-${req.user._id.toString().slice(-6).toUpperCase()}`;
      let rollNumber = generatedRoll;
      const existingRoll = await Student.findOne({ rollNumber });
      if (existingRoll) {
        rollNumber = `ROLL-${Date.now().toString().slice(-6)}`;
      }

      student = await Student.create({
        userId: req.user._id,
        name: req.user.username,
        rollNumber,
        dob: null,
        college: '',
        branch: '',
        section: '',
        leetcodeUsername: '',
        codeforcesUsername: '',
        githubUsername: '',
        gfgUsername: '',
        codechefUsername: '',
        problemsSolved: 1,
      });
    } else {
      student.problemsSolved = (student.problemsSolved || 0) + 1;
      await student.save();
    }

    const displayName = getDisplayName(student);

    res.status(200).json({
      message: 'Problems solved counter incremented successfully',
      problemsSolved: student.problemsSolved,
      student: {
        ...student.toPublicJSON(),
        displayName,
      },
    });
  } catch (error) {
    res.status(500).json({ message: error.message || 'Server error updating problems solved count' });
  }
};

// @desc    Fetch & refresh stats from platforms and save StatsSnapshot documents
// @route   POST /api/students/:id/refresh-stats?force=true
// @access  Private
const refreshStudentStats = async (req, res) => {
  try {
    const student = await Student.findById(req.params.id);
    if (!student) {
      return res.status(404).json({ message: 'Student not found' });
    }

    const forceRefresh = req.query.force === 'true' || req.body?.force === true;
    const requestedPlatform = req.query.platform || req.body?.platform;
    const directUsername =
      req.body?.username ||
      req.query?.username ||
      req.body?.leetcodeUsername ||
      req.body?.codeforcesUsername ||
      req.body?.githubUsername ||
      req.body?.gfgUsername ||
      req.body?.codechefUsername;

    const platformFetchers = [
      {
        platform: 'leetcode',
        username: (requestedPlatform === 'leetcode' && directUsername) ? directUsername : student.leetcodeUsername,
        fn: getLeetcodeStats,
      },
      {
        platform: 'codeforces',
        username: (requestedPlatform === 'codeforces' && directUsername) ? directUsername : student.codeforcesUsername,
        fn: getCodeforcesStats,
      },
      {
        platform: 'github',
        username: (requestedPlatform === 'github' && directUsername) ? directUsername : student.githubUsername,
        fn: getGithubStats,
      },
      {
        platform: 'gfg',
        username: (requestedPlatform === 'gfg' && directUsername) ? directUsername : student.gfgUsername,
        fn: getGfgStats,
      },
      {
        platform: 'codechef',
        username: (requestedPlatform === 'codechef' && directUsername) ? directUsername : student.codechefUsername,
        fn: getCodechefStats,
      },
    ];

    const activeFetchers = requestedPlatform
      ? platformFetchers.filter((p) => p.platform.toLowerCase() === requestedPlatform.toString().toLowerCase())
      : platformFetchers;

    const results = await Promise.allSettled(
      activeFetchers.map(async ({ platform, username, fn }) => {
        if (!username || !username.trim()) {
          return { platform, status: 'skipped', reason: 'No username configured', data: null };
        }
        const trimmedUser = username.trim();
        const data = await fn(trimmedUser, { forceRefresh });
        if (!data || data.rateLimited || data.notFound || data.error) {
          const platformLabels = {
            leetcode: 'LeetCode',
            codeforces: 'Codeforces',
            github: 'GitHub',
            gfg: 'GeeksforGeeks',
            codechef: 'CodeChef',
          };
          const pLabel = platformLabels[platform.toLowerCase()] || platform.toUpperCase();
          const errorMsg =
            data?.message ||
            `Couldn't verify this ${pLabel} username right now, the source may be temporarily unavailable`;
          throw new Error(errorMsg);
        }
        return { platform, status: 'fulfilled', data };
      })
    );

    const summary = {
      succeeded: [],
      failed: [],
      skipped: [],
    };
    const snapshotsToInsert = [];
    const responsePayload = {};
    const statsForScore = {};

    let studentUpdated = false;
    for (let idx = 0; idx < results.length; idx++) {
      const result = results[idx];
      const platform = activeFetchers[idx].platform;
      if (result.status === 'fulfilled') {
        if (result.value.status === 'skipped') {
          summary.skipped.push(platform);
          responsePayload[platform] = null;
        } else {
          const { data } = result.value;
          summary.succeeded.push(platform);
          responsePayload[platform] = data;
          statsForScore[platform] = data;
          snapshotsToInsert.push({ studentId: student._id, platform, data });

          if (platform === 'leetcode' && data) {
            student.leetcodeContestRating = data.contestRating ?? null;
            student.leetcodeContestGlobalRank = data.contestGlobalRank ?? null;
            student.leetcodeContestsAttended = data.contestsAttended ?? 0;
            student.leetcodeContestTopPercentage = data.contestTopPercentage ?? null;
            studentUpdated = true;
          }
        }
      } else {
        summary.failed.push({
          platform,
          reason: result.reason?.message || 'Fetch failed',
        });
        responsePayload[platform] = null;
      }
    }

    const createdSnapshots = snapshotsToInsert.length > 0 ? await StatsSnapshot.insertMany(snapshotsToInsert) : [];

    if (snapshotsToInsert.length > 0) {
      const existingMap = await getLatestSnapshotsMap([student._id]);
      const mergedStats = { ...(existingMap.get(String(student._id))?.stats || {}), ...statsForScore };
      student.compositeScore = computeCompositeScore(mergedStats);
      studentUpdated = true;
    }

    if (studentUpdated) {
      await student.save();
    }

    appCache.deleteByPrefix('leaderboard:');

    res.status(200).json({
      studentId: student._id,
      summary,
      snapshots: createdSnapshots,
      ...responsePayload,
    });
  } catch (error) {
    if (error.kind === 'ObjectId') {
      return res.status(400).json({ message: 'Invalid student ID format' });
    }
    res.status(500).json({ message: error.message || 'Server error refreshing student stats' });
  }
};

// @desc    Bulk refresh all students with limited concurrency (5 at a time)
// @route   POST /api/students/refresh-all?force=true
// @access  Private
const refreshAllStudents = async (req, res) => {
  try {
    const forceRefresh = req.query.force === 'true' || req.body?.force === true;
    const students = await Student.find().select('-dob').lean();

    const snapshotsToInsert = [];
    const bulkOps = [];
    let refreshedCount = 0;

    await Promise.all(
      students.map((student) =>
        refreshLimiter(async () => {
          const { settled } = await fetchPlatformMap(student, { forceRefresh });
          const statsObj = {};
          const setFields = {};
          let hasNewData = false;

          settled.forEach((result) => {
            if (result.status === 'fulfilled' && result.value.status === 'fulfilled') {
              const { platform, data } = result.value;
              statsObj[platform] = data;
              snapshotsToInsert.push({ studentId: student._id, platform, data });
              hasNewData = true;
              if (platform === 'leetcode') {
                setFields.leetcodeContestRating = data.contestRating ?? null;
                setFields.leetcodeContestGlobalRank = data.contestGlobalRank ?? null;
                setFields.leetcodeContestsAttended = data.contestsAttended ?? 0;
                setFields.leetcodeContestTopPercentage = data.contestTopPercentage ?? null;
              }
            }
          });

          if (hasNewData) {
            setFields.compositeScore = computeCompositeScore(statsObj);
            bulkOps.push({
              updateOne: {
                filter: { _id: student._id },
                update: { $set: setFields },
              },
            });
            refreshedCount++;
          }
        })
      )
    );

    if (snapshotsToInsert.length > 0) {
      await StatsSnapshot.insertMany(snapshotsToInsert);
    }
    if (bulkOps.length > 0) {
      await Student.bulkWrite(bulkOps);
    }

    appCache.deleteByPrefix('leaderboard:');

    res.status(200).json({
      message: `Refreshed ${refreshedCount} of ${students.length} students`,
      refreshedCount,
      totalStudents: students.length,
    });
  } catch (error) {
    res.status(500).json({ message: error.message || 'Server error during bulk refresh' });
  }
};



// @desc    Compare two students and get their profiles & latest stats snapshots
// @route   GET /api/students/compare?a=id1&b=id2
// @access  Public
const compareStudents = async (req, res) => {
  try {
    const { a, b } = req.query;

    if (!a || !b) {
      return res.status(400).json({ message: 'Both student IDs (a and b) are required for comparison' });
    }

    const [studentA, studentB] = await Promise.all([
      Student.findById(a).select('-dob').lean(),
      Student.findById(b).select('-dob').lean(),
    ]);

    if (!studentA || !studentB) {
      return res.status(404).json({
        message: !studentA && !studentB
          ? 'Neither student was found'
          : !studentA
          ? `Student A (${a}) not found`
          : `Student B (${b}) not found`,
      });
    }

    const snapshotsMap = await getLatestSnapshotsMap([studentA._id, studentB._id]);
    const entryA = snapshotsMap.get(String(studentA._id))?.stats || {};
    const entryB = snapshotsMap.get(String(studentB._id))?.stats || {};

    const statsA = {
      leetcode: entryA.leetcode || null,
      codeforces: entryA.codeforces || null,
      github: entryA.github || null,
      gfg: entryA.gfg || null,
      codechef: entryA.codechef || null,
    };

    const statsB = {
      leetcode: entryB.leetcode || null,
      codeforces: entryB.codeforces || null,
      github: entryB.github || null,
      gfg: entryB.gfg || null,
      codechef: entryB.codechef || null,
    };

    const displayNameA = getDisplayName(studentA);
    const displayNameB = getDisplayName(studentB);

    const compositeScoreA = computeCompositeScore(statsA);
    const compositeScoreB = computeCompositeScore(statsB);

    res.status(200).json({
      studentA: {
        ...studentA,
        displayName: displayNameA,
        stats: statsA,
        compositeScore: compositeScoreA,
      },
      studentB: {
        ...studentB,
        displayName: displayNameB,
        stats: statsB,
        compositeScore: compositeScoreB,
      },
    });
  } catch (error) {
    if (error.kind === 'ObjectId') {
      return res.status(400).json({ message: 'Invalid student ID format' });
    }
    res.status(500).json({ message: error.message || 'Server error comparing students' });
  }
};

// @desc    Get monthly top performers and most improved students
// @route   GET /api/monthly-top-performers?month=YYYY-MM
// @access  Public
const getMonthlyTopPerformers = async (req, res) => {
  try {
    let { month } = req.query;

    // If no month is provided, default to current month or latest available month in DB
    if (!month) {
      const latestRecord = await MonthlyRecord.findOne().sort({ month: -1 }).lean();
      month = latestRecord ? latestRecord.month : new Date().toISOString().slice(0, 7);
    }

    const records = await MonthlyRecord.find({ month })
      .populate({ path: 'studentId', select: '-dob' })
      .sort({ compositeScore: -1 })
      .lean();

    // Filter valid records where student exists
    const validRecords = records.filter((r) => r.studentId);

    // Format top 3 by composite score
    const topPerformers = validRecords.slice(0, 3).map((r) => {
      const student = r.studentId;
      return {
        _id: student._id,
        name: student.name,
        displayName: getDisplayName(student),
        college: student.college,
        branch: student.branch,
        section: student.section,
        compositeScore: r.compositeScore,
        scoreDelta: r.scoreDelta,
        rank: r.rank,
        leetcodeUsername: student.leetcodeUsername,
        codeforcesUsername: student.codeforcesUsername,
        githubUsername: student.githubUsername,
        gfgUsername: student.gfgUsername,
        codechefUsername: student.codechefUsername,
      };
    });

    // Format top 3 most improved (sorted by scoreDelta desc)
    const mostImproved = [...validRecords]
      .sort((a, b) => b.scoreDelta - a.scoreDelta)
      .slice(0, 3)
      .map((r) => {
        const student = r.studentId;
        return {
          _id: student._id,
          name: student.name,
          displayName: getDisplayName(student),
          college: student.college,
          branch: student.branch,
          section: student.section,
          compositeScore: r.compositeScore,
          scoreDelta: r.scoreDelta,
          rank: r.rank,
          leetcodeUsername: student.leetcodeUsername,
          codeforcesUsername: student.codeforcesUsername,
          githubUsername: student.githubUsername,
          gfgUsername: student.gfgUsername,
          codechefUsername: student.codechefUsername,
        };
      });

    res.status(200).json({
      month,
      topPerformers,
      mostImproved,
    });
  } catch (error) {
    res.status(500).json({ message: error.message || 'Server error fetching monthly top performers' });
  }
};

module.exports = {
  getAllStudents,
  getMyStudentProfile,
  updateMyStudentProfile,
  getStudentById,
  incrementProblemsSolved,
  refreshStudentStats,
  refreshAllStudents,
  compareStudents,
  getMonthlyTopPerformers,
};
