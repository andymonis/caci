// The time tool's own data folder (T-483). Moving the clock on can end logins and, at the next start, clear old log entries, so the tool
// works only in a folder it made itself: it puts a file there that says so, which also keeps how far on the clock is between runs.
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

export const DEFAULT_FOLDER = './data-time';
export const MARK = 'time-tool.json';

/** Opens (or makes) the folder. `problem` says why it may not be used; nothing in it is changed then. `real` is the app's own folder. */
export function openFolder(path, real = './data') {
  const dir = resolve(path);
  const app = resolve(real);
  if (dir === app || dir.startsWith(`${app}/`)) return { problem: `${path} is the app's own data: choose another folder` };
  const mark = join(dir, MARK);
  if (!existsSync(mark)) {
    if (existsSync(dir) && readdirSync(dir).length > 0) return { problem: `${path} was not made by this tool, so its data is left alone: choose an empty or a new folder` };
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    writeFileSync(mark, JSON.stringify({ shift: 0 }), { mode: 0o600 });
  }
  let shift;
  try {
    shift = JSON.parse(readFileSync(mark, 'utf8')).shift;
  } catch {
    shift = undefined;
  }
  if (!Number.isSafeInteger(shift) || shift < 0) return { problem: `${join(path, MARK)} cannot be read, so the time its data is from is not known: choose a fresh folder` };
  return {
    dir,
    shift,
    /** Keeps how far on the clock is, all or nothing, so a stop half way leaves the last one. */
    save(ms) {
      writeFileSync(`${mark}.new`, JSON.stringify({ shift: Math.round(ms) }), { mode: 0o600 });
      renameSync(`${mark}.new`, mark);
    },
  };
}
