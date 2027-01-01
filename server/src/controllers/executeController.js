const { executeCode } = require('../services/freeCompilerService');

// @desc    Execute code using Judge0 API
// @route   POST /api/execute
// @access  Public
const handleCodeExecution = async (req, res) => {
  try {
    const { language, code, stdin } = req.body;

    if (!code || typeof code !== 'string') {
      return res.status(400).json({ message: 'Source code is required' });
    }

    if (code.length > 100000 || (stdin != null && (typeof stdin !== 'string' || stdin.length > 100000))) {
      return res.status(400).json({ message: 'Code and input must be text under 100,000 characters' });
    }

    if (!language) {
      return res.status(400).json({ message: 'Language specification is required' });
    }

    const result = await executeCode({ language, code, stdin });
    res.status(200).json(result);
  } catch (error) {
    res.status(500).json({
      stdout: '',
      stderr: error.message || 'Internal server error executing code',
      status: 'Server Error',
      time: '0 s',
      memory: '0 KB',
    });
  }
};

module.exports = { handleCodeExecution };
