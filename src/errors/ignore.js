import { reportError } from './report.js';

// A thing that's already gone is the result cleanup wanted: a deleted file, an ended process, a closed tab or socket.
const GONE_CODES = new Set(['ENOENT', 'ESRCH', 'EPIPE', 'ECONNRESET', 'ERR_STREAM_DESTROYED', 'ERR_STREAM_PREMATURE_CLOSE', 'ERR_SERVER_NOT_RUNNING']);
const GONE_MESSAGES = /no tab with id|no window with id|no frame with id|already closed|not running|is closed|has been closed|aborted/i;

/** True when `error` says the thing was already gone (see GONE_CODES and GONE_MESSAGES). */
export function isGone(error) {
  if (error?.name === 'AbortError') return true;
  if (GONE_CODES.has(error?.code)) return true;
  return GONE_MESSAGES.test(String(error?.message ?? error));
}

/**
 * Cleanup that may find its target already gone: `ignoreIfGone(fs.rm(tmp), 'remove the temp copy')`.
 * Resolves either way. "Already gone" errors are dropped; any other is logged with `why` and sent with reportError
 * (when the page started error reports), so a real failure is never silent. For cleanup only: a call whose result
 * matters handles its error or lets it go up.
 * @param {Promise<unknown> | (() => unknown)} work a promise, or a function to call (sync throws count too)
 * @param {string} why what the cleanup was for, in a few words
 * @returns {Promise<void>}
 */
export async function ignoreIfGone(work, why) {
  if (!why) throw new Error('ignoreIfGone needs a reason');
  try {
    await (typeof work === 'function' ? work() : work);
  } catch (error) {
    if (isGone(error)) return;
    console.error(`[${why}]`, error);
    reportError(error, { where: why });
  }
}
