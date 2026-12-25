/** What the benchmark and the load test have in common. */

/** Different problems, because the service desk refuses a nearly identical ticket from the same person. */
export const PROBLEMS: readonly string[] = [
  'Printer on the third floor jams',
  'Webcam shows a black image',
  'Headset microphone is muted',
  'Docking station does not charge',
  'Projector flickers during presentations',
  'Badge reader rejects my card',
  'Calendar invitations arrive twice',
  'Spreadsheet macro stopped working',
  'Browser extension was blocked',
  'Antivirus quarantined an installer',
  'Shared mailbox disappeared',
  'Meeting room tablet is frozen',
  'Keyboard types wrong characters',
  'Backup drive is not recognized',
  'Digital certificate expired',
  'Scanner sends blurry files',
  'Phone extension has no dial tone',
  'Database report times out',
  'Wireless mouse disconnects',
  'License for the design tool ended',
];

export const wait = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

export async function untilReady(url: string): Promise<void> {
  for (let i = 0; i < 60; i++) {
    if (
      await fetch(url).then(
        () => true,
        () => false,
      )
    )
      return;
    await wait(500);
  }
  throw new Error(`${url} did not start.`);
}

export const percentile = (sorted: readonly number[], p: number) =>
  sorted[Math.ceil((p / 100) * sorted.length) - 1] ?? NaN;
