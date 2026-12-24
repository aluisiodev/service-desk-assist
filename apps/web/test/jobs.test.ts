import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { startJobs } from '@/server/jobs';
import { silentLogger } from '@/server/log';

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

it('runs at once and at every interval, and a failure does not stop the next turn', async () => {
  const log = { ...silentLogger, warn: vi.fn() };
  const run = vi.fn<() => Promise<void>>().mockRejectedValueOnce(new Error('down')).mockResolvedValue();
  const stop = startJobs([{ name: 'cleaning', everyMs: 1000, run }], log);
  await vi.advanceTimersByTimeAsync(0);
  expect(run).toHaveBeenCalledTimes(1);
  expect(log.warn).toHaveBeenCalledWith('job failed', { job: 'cleaning' }, expect.any(Error));
  await vi.advanceTimersByTimeAsync(2000);
  expect(run).toHaveBeenCalledTimes(3);
  stop();
  await vi.advanceTimersByTimeAsync(5000);
  expect(run).toHaveBeenCalledTimes(3);
});

it('a slow turn is not started again on top of itself', async () => {
  const run = vi.fn(() => new Promise<void>((resolve) => setTimeout(resolve, 2500)));
  const stop = startJobs([{ name: 'slow', everyMs: 1000, run }]);
  await vi.advanceTimersByTimeAsync(2400);
  expect(run).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(700);
  expect(run).toHaveBeenCalledTimes(2);
  stop();
});
