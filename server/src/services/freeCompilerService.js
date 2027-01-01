const axios = require('axios');

const LANGUAGES = {
  python: { slug: 'python', filename: 'main.py' },
  py: { slug: 'python', filename: 'main.py' },
  cpp: { slug: 'c++', filename: 'main.cpp' },
  'c++': { slug: 'c++', filename: 'main.cpp' },
  java: { slug: 'java', filename: 'Main.java' },
};

async function runFallback(language, code, stdin, primaryFailure) {
  const compiler = { python: 'cpython-3.12.16', 'c++': 'gcc-13.2.0', java: 'openjdk-jdk-21+35' }[language];
  const payload = { compiler, code, stdin, save: false };
  if (language === 'java') {
    if (/^\s*package\s+/m.test(code)) {
      return { stdout: '', stderr: 'Package declarations are not supported by the fallback compiler.', status: 'Compilation Error', time: '—', memory: '—' };
    }
    const name = code.match(/\bpublic\s+(?:final\s+)?class\s+([A-Za-z_$][\w$]*)/)?.[1]
      || code.match(/\bclass\s+([A-Za-z_$][\w$]*)/)?.[1] || 'Main';
    payload.code = 'public class prog { public static void main(String[] args) throws Exception { ' + name + '.main(args); } }';
    payload.codes = [{ file: name + '.java', code }];
  }
  try {
    const { data } = await axios.post('https://wandbox.org/api/compile.json', payload, { timeout: 30000, maxContentLength: 2 * 1024 * 1024 });
    return {
      stdout: data.program_output || '',
      stderr: data.compiler_error || data.program_error || '',
      status: String(data.status) === '0' ? 'Accepted' : data.compiler_error ? 'Compilation Error' : 'Runtime Error',
      time: '—', memory: '—',
    };
  } catch (err) {
    const fallbackFailure = err.response?.status || err.code || 'unavailable';
    return { stdout: '', stderr: 'Compiler services unavailable (CodeCompiler: ' + primaryFailure + ', Wandbox: ' + fallbackFailure + '). Please try again later.', status: 'Error', time: '—', memory: '—' };
  }
}

async function executeCode({ language, code, stdin = '' }) {
  const lang = typeof language === 'string' && LANGUAGES[language.toLowerCase().trim()];
  if (!lang) return { stdout: '', stderr: 'Unsupported language', status: 'Error', time: '—', memory: '—' };
  const input = typeof stdin === 'string' ? stdin : '';
  let failure = 'unavailable';
  try {
    const { data } = await axios.post('https://codecompiler.forgesparse.com/api/run', {
      language: lang.slug, version: 'default',
      files: [{ name: lang.filename, content: code }], stdin: input,
    }, { timeout: 30000, maxContentLength: 2 * 1024 * 1024 });
    if (data.code === 0 || data.code === 1) {
      return {
        stdout: typeof data.stdout === 'string' ? data.stdout : '',
        stderr: typeof data.stderr === 'string' && data.stderr ? data.stderr : data.code === 1 ? (data.error || 'Program failed') : '',
        status: data.code === 0 && !data.error ? 'Accepted' : data.error === 'Compilation Error' ? 'Compilation Error' : 'Runtime Error',
        time: '—', memory: '—',
      };
    }
    failure = 'service error';
  } catch (err) {
    failure = err.response?.status || err.code || 'unavailable';
  }
  return runFallback(lang.slug, code, input, failure);
}

module.exports = { executeCode };
