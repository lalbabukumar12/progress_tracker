const axios = require('axios');

const COMPILERS = {
  python: 'python-3.14', py: 'python-3.14',
  cpp: 'g++-15', 'c++': 'g++-15', java: 'openjdk-25',
};

async function executeCode({ language, code, stdin = '' }) {
  const compiler = typeof language === 'string' && COMPILERS[language.toLowerCase().trim()];
  const empty = { stdout: '', stderr: '', status: 'Error', time: '—', memory: '—' };
  if (!compiler) return { ...empty, stderr: 'Unsupported language' };
  const key = process.env.ONLINECOMPILER_API_KEY?.trim();
  const url = key
    ? 'https://api.onlinecompiler.io/api/run-code-sync/'
    : 'https://api.onlinecompiler.io/api/guest/run-code/';
  const input = typeof stdin === 'string' ? stdin : '';
  if (!key && Buffer.byteLength(input, 'utf8') > 65536) {
    return { ...empty, stderr: 'Guest compiler input is limited to 64 KB.' };
  }
  try {
    const { data } = await axios.post(url, { compiler, code, input }, {
      headers: key ? { Authorization: key } : {},
      timeout: 40000, maxContentLength: 2 * 1024 * 1024,
    });
    const success = data.status === 'success' && data.exit_code === 0;
    return {
      stdout: success ? (data.output || '') : '',
      stderr: success ? (data.error || '') : (data.error || data.output || 'Program failed'),
      status: success ? 'Accepted' : data.status === 'compile_error' ? 'Compilation Error' : 'Runtime Error',
      time: data.time ? data.time + ' s' : '—',
      memory: data.memory ? data.memory + ' KB' : '—',
    };
  } catch (err) {
    const status = err.response?.status;
    return { ...empty, stderr: status === 429
      ? 'Free compiler limit reached. Try later or configure an OnlineCompiler API key.'
      : 'Compiler service unavailable' + (status ? ' (HTTP ' + status + ')' : '') + '. Please try again later.' };
  }
}

module.exports = { executeCode };
