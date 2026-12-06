export const USER_MAP_LAYER_ID = 'user-map';
export const USER_DRAWINGS_ID = `${USER_MAP_LAYER_ID}:drawings`;

/** Session-owned agent output, independent of the Data Layers manager. */
export function createUserMapLayer({ onChange = () => {} } = {}) {
  const contents = new Map();
  let destroyed = false;

  function publish() {
    onChange({
      layerId: USER_MAP_LAYER_ID,
      count: [...contents.values()].reduce(
        (sum, entry) => sum + entry.count,
        0,
      ),
      error: [...contents.values()]
        .map((entry) => entry.error)
        .filter(Boolean)
        .join('; '),
    });
  }

  function register(id, { clear }) {
    if (destroyed) throw new Error('The user map layer has been disposed');
    if (
      typeof id !== 'string' ||
      !id ||
      contents.has(id) ||
      typeof clear !== 'function'
    )
      throw new Error(
        'User map content needs a unique ID and a clear operation',
      );
    const entry = { count: 0, error: '', clear };
    contents.set(id, entry);
    return {
      publish({ count, error = '' }) {
        if (destroyed) throw new Error('The user map layer has been disposed');
        if (!Number.isSafeInteger(count) || count < 0)
          throw new Error(
            'User map content count must be a nonnegative integer',
          );
        entry.count = count;
        entry.error = error;
        publish();
      },
    };
  }

  function clear() {
    if (destroyed) throw new Error('The user map layer has been disposed');
    const errors = [];
    for (const entry of contents.values()) {
      try {
        entry.clear();
        entry.count = 0;
        entry.error = '';
      } catch (error) {
        entry.error = error.message;
        errors.push(error);
      }
    }
    publish();
    if (errors.length)
      throw new AggregateError(
        errors,
        `Could not clear user map data: ${errors.map((error) => error.message).join('; ')}`,
      );
  }

  return {
    id: USER_MAP_LAYER_ID,
    register,
    clear,
    destroy() {
      if (destroyed) return;
      clear();
      destroyed = true;
      contents.clear();
      publish();
    },
  };
}
