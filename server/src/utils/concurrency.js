/**
 * Creates a concurrency limiter (similar to p-limit) that runs at most
 * `concurrency` async tasks at a time.
 * @param {number} concurrency
 */
const createLimiter = (concurrency = 5) => {
  const queue = [];
  let activeCount = 0;

  const next = () => {
    if (activeCount >= concurrency || queue.length === 0) return;
    activeCount++;
    const { fn, resolve, reject } = queue.shift();
    Promise.resolve()
      .then(fn)
      .then(resolve, reject)
      .finally(() => {
        activeCount--;
        next();
      });
  };

  return (fn) =>
    new Promise((resolve, reject) => {
      queue.push({ fn, resolve, reject });
      next();
    });
};

module.exports = { createLimiter };
