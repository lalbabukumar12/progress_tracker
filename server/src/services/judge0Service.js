const axios = require('axios');

const LANGUAGE_MAP = { python: 71, py: 71, cpp: 54, 'c++': 54, java: 62 };
const WANDBOX_COMPILERS = {
  python: 'cpython-3.12.16',
  py: 'cpython-3.12.16',
  cpp: 'gcc-13.2.0',
  'c++': 'gcc-13.2.0',
  java: 'openjdk-jdk-21+35',
};

// Wandbox names the primary Java file prog.java. Compile the user's original
// file alongside a small launcher so public class names such as Main work.
function buildWandboxPayload(language, code, stdin = '') {
  const compiler = WANDBOX_COMPILERS[language];
  if (!compiler) throw new Error('Unsupported programming language');
  const payload = { compiler, code, stdin, save: false };
  if (language !== 'java') return payload;

  const clean = code.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/\/\/[^\n]*/g, ' ');
  const className = clean.match(/\bpublic\s+(?:(?:final|abstract|sealed|non-sealed)\s+)*class\s+([\w$]+)/)?.[1]
    || clean.match(/\bclass\s+(Main)\b/)?.[1]
    || clean.match(/\bclass\s+([\w$]+)/)?.[1];
  if (!className) throw new Error('Java code must contain a class with a main method');
  const packageName = clean.match(/^\s*package\s+([\w.]+)\s*;/m)?.[1] || '';
  if (className === 'prog' && !packageName) return payload;
  const qualifiedName = packageName ? packageName + '.' + className : className;
  const file = (packageName ? packageName.replace(/\./g, '/') + '/' : '') + className + '.java';
  payload.code = 'class prog { public static void main(String[] args) throws Exception { '
    + qualifiedName + '.main(args); } }';
  payload.codes = [{ file, code }];
  return payload;
}

function failure(message) {
  return { stdout: '', stderr: message, status: 'Error', time: '0 s', memory: '0 KB' };
}

async function executeCode({ language, code, stdin = '' }) {
  const lang = String(language || '').toLowerCase().trim();
  if (!Object.hasOwn(LANGUAGE_MAP, lang)) return failure('Unsupported programming language');
  const key = (process.env.RAPIDAPI_KEY || '').trim();
  try {
    if (key && process.env.CODE_RUNNER !== 'wandbox') {
      const { data } = await axios.post(
        'https://judge0-ce.p.rapidapi.com/submissions?base64_encoded=false&wait=true',
        { language_id: LANGUAGE_MAP[lang], source_code: code, stdin: stdin || '' },
        { headers: { 'Content-Type': 'application/json', 'x-rapidapi-host': 'judge0-ce.p.rapidapi.com', 'x-rapidapi-key': key }, timeout: 20000, maxContentLength: 1024 * 1024 }
      );
      return {
        stdout: data.stdout || '',
        stderr: data.stderr || data.compile_output || '',
        status: data.status?.description || 'Executed',
        time: data.time ? data.time + ' s' : '0 s',
        memory: data.memory ? data.memory + ' KB' : '0 KB',
      };
    }

    const payload = buildWandboxPayload(lang, code, stdin || '');
    const { data } = await axios.post('https://wandbox.org/api/compile.json', payload, {
      headers: { 'Content-Type': 'application/json' },
      timeout: 30000,
      maxContentLength: 1024 * 1024,
    });
    const compileError = data.compiler_error || '';
    const runtimeError = data.program_error || '';
    const accepted = String(data.status) === '0';
    return {
      stdout: data.program_output || '',
      stderr: [compileError, runtimeError].filter(Boolean).join('\n'),
      status: accepted ? 'Accepted' : compileError ? 'Compilation Error' : 'Runtime Error',
      time: '—',
      memory: '—',
    };
  } catch (error) {
    if (!error.isAxiosError) return failure(error.message || 'Invalid code submission');
    const status = error.response?.status;
    if (status === 429) return failure('The code sandbox is busy. Please try again later.');
    return failure('The code sandbox is unavailable. Please try again later.');
  }
}

module.exports = { executeCode, LANGUAGE_MAP, buildWandboxPayload };
