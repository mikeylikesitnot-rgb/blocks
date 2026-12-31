// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ignoreIfGone, isGone } from '../src/errors/ignore.js';

let logged;
beforeEach(() => {
  logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  logged.mockRestore();
});

const fail = (props) => Object.assign(new Error(props.message ?? 'failed'), props);

describe('ignoreIfGone', () => {
  it('drops errors that say the thing was already gone', async () => {
    for (const error of [fail({ code: 'ENOENT' }), fail({ message: 'No tab with id: 12.' }), fail({ name: 'AbortError' }), fail({ code: 'ERR_SERVER_NOT_RUNNING' })]) {
      expect(isGone(error)).toBe(true);
      await expect(ignoreIfGone(Promise.reject(error), 'clean up')).resolves.toBeUndefined();
    }
    expect(logged).not.toHaveBeenCalled();
  });

  it('logs any other error with the reason, and still resolves', async () => {
    await expect(ignoreIfGone(Promise.reject(fail({ code: 'EACCES', message: 'permission denied' })), 'remove the temp copy')).resolves.toBeUndefined();
    expect(logged).toHaveBeenCalledWith('[remove the temp copy]', expect.objectContaining({ code: 'EACCES' }));
  });

  it('takes a function, sync throws included', async () => {
    await ignoreIfGone(() => {
      throw fail({ code: 'ESRCH' });
    }, 'stop the child');
    expect(logged).not.toHaveBeenCalled();
    await ignoreIfGone(() => {
      throw fail({ message: 'disk full' });
    }, 'stop the child');
    expect(logged).toHaveBeenCalledTimes(1);
  });

  it('needs a reason', async () => {
    await expect(ignoreIfGone(Promise.resolve(), '')).rejects.toThrow('needs a reason');
  });
});
