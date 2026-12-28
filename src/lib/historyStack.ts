/**
 * Pure, testable bounded undo/redo stack helper used by Page Designer.
 * Zero React coupling so unit tests can verify undo/redo transitions directly.
 */
export interface HistoryStack<T> {
  past: T[];
  present: T;
  future: T[];
  maxSize: number;
}

export function createHistoryStack<T>(initial: T, maxSize = 60): HistoryStack<T> {
  return {
    past: [],
    present: structuredClone(initial),
    future: [],
    maxSize: Math.max(5, maxSize),
  };
}

export function pushHistory<T>(stack: HistoryStack<T>, next: T): HistoryStack<T> {
  const nextPast = [...stack.past, structuredClone(stack.present)];
  const trimmedPast =
    nextPast.length > stack.maxSize
      ? nextPast.slice(nextPast.length - stack.maxSize)
      : nextPast;
  return {
    past: trimmedPast,
    present: structuredClone(next),
    future: [],
    maxSize: stack.maxSize,
  };
}

export function undoHistory<T>(stack: HistoryStack<T>): HistoryStack<T> {
  if (stack.past.length === 0) return stack;
  const previous = stack.past[stack.past.length - 1];
  return {
    past: stack.past.slice(0, stack.past.length - 1),
    present: structuredClone(previous),
    future: [structuredClone(stack.present), ...stack.future],
    maxSize: stack.maxSize,
  };
}

export function redoHistory<T>(stack: HistoryStack<T>): HistoryStack<T> {
  if (stack.future.length === 0) return stack;
  const next = stack.future[0];
  return {
    past: [...stack.past, structuredClone(stack.present)],
    present: structuredClone(next),
    future: stack.future.slice(1),
    maxSize: stack.maxSize,
  };
}

export function resetHistory<T>(stack: HistoryStack<T>, value: T): HistoryStack<T> {
  return createHistoryStack(value, stack.maxSize);
}
