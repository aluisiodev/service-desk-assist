/** Work that the app does by itself, without a request. */
export interface Job {
  readonly name: string;
  readonly everyMs: number;
  run(): Promise<unknown>;
}

/**
 * Runs each job now and then at its interval, never twice at the same time. A failure is logged
 * and tried again at the next turn. Returns a function that stops them.
 */
export function startJobs(
  jobs: readonly Job[],
  log: (message: string, extra?: unknown) => void = (m, e) => console.warn(`[jobs] ${m}`, e ?? ''),
): () => void {
  const timers = jobs.map((job) => {
    let running = false;
    const turn = async () => {
      if (running) return;
      running = true;
      try {
        await job.run();
      } catch (err) {
        log(`${job.name} failed`, err);
      } finally {
        running = false;
      }
    };
    void turn();
    // unref: a job never keeps the process alive.
    return setInterval(() => void turn(), job.everyMs).unref();
  });
  return () => timers.forEach((t) => clearInterval(t));
}
