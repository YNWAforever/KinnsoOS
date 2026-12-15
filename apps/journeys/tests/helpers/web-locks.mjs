// Share one instance across tabs that use the same origin.
export function createWebLocks() {
  const tails = new Map();
  return {
    request(name, options, callback) {
      if (typeof options === 'function') {
        callback = options;
        options = {};
      }
      if (options.mode && options.mode !== 'exclusive') throw Error('Expected an exclusive lock');
      const previous = tails.get(name);
      if (previous && options.ifAvailable) return Promise.resolve().then(() => callback(null));

      const result = (previous ?? Promise.resolve()).then(() => callback({name, mode: 'exclusive'}));
      const tail = result.then(() => {}, () => {});
      tails.set(name, tail);
      return result.finally(() => {
        if (tails.get(name) === tail) tails.delete(name);
      });
    },
  };
}
