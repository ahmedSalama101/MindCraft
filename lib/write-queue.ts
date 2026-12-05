/**
 * Writes to one document, in the order they were asked for.
 *
 * IndexedDB commits transactions in the order they are created, but the *promises* the app awaits do not
 * order anything: an autosave started before a purge can still be in flight when the purge writes, and
 * then lands after it and puts back what the purge removed. Chaining every write for a document behind the
 * previous one makes "the last thing asked for" and "the last thing on the device" the same thing.
 *
 * The queue is over operations, not over values, because not every write is a plain `put`: an assist-applied
 * edit and an import both have to compare-and-set inside their own transaction, and they belong in the same
 * order as the autosave they can overtake.
 */
export function createSerialQueue(): <T>(operation: () => Promise<T>) => Promise<T> {
  let tail: Promise<unknown> = Promise.resolve();
  return <T,>(operation: () => Promise<T>): Promise<T> => {
    // A failed operation must not stop the ones behind it: the caller sees the rejection, the queue moves on.
    const run = tail.then(operation, operation);
    tail = run.catch(() => undefined);
    return run;
  };
}

export function createWriteQueue<T>(write: (value: T) => Promise<void>): (value: T) => Promise<void> {
  const queue = createSerialQueue();
  return (value: T) => queue(() => write(value));
}
