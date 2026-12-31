import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { validFiles } from '../llm/controls/fixtures.test-util.js';
import { CHECK_FILES, CHECK_NAMES, defaultControlsDir, loadCheckTexts, loadControlsFolder, loadModels, loadOtherControls, loadPulseText, loadVerbs, MAX_PULSE_CHARS, MAX_VERBS_BYTES } from './controls-files.js';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
const folder = (files: Record<string, string | Buffer> = validFiles()): string => {
  const dir = mkdtempSync(join(tmpdir(), 'caci-controls-'));
  dirs.push(dir);
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(join(dir, name.split('/')[0] as string), { recursive: true });
    writeFileSync(join(dir, ...name.split('/')), text);
  }
  return dir;
};
const problems = (dir: string): readonly string[] => {
  const r = loadControlsFolder(dir);
  if (r.ok) throw new Error('expected problems');
  return r.error;
};

describe('loading the controls folder', () => {
  it('reads the six files and gives the checked controls', () => {
    const r = loadControlsFolder(folder());
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.value.status.settings.maxPoints).toBe(5);
      expect(r.value.categorise.system.slots).toContain('itemId');
    }
  });

  it('reads UTF-8 as it is', () => {
    const files = validFiles();
    files['status/system.txt'] = 'Status é 😀 {{entryCount}}';
    const r = loadControlsFolder(folder(files));
    expect(r.ok && r.value.status.system.text).toBe('Status é 😀 {{entryCount}}');
  });

  it('never reads or returns anything that is not one of the six files', () => {
    const dir = folder();
    writeFileSync(join(dir, 'secret.txt'), 'TOP SECRET');
    writeFileSync(join(dir, '.env'), 'KEY=1');
    writeFileSync(join(dir, 'status', 'extra.txt'), 'EXTRA-CONTENT');
    mkdirSync(join(dir, 'more'));
    writeFileSync(join(dir, 'more', 'x.txt'), 'hidden');
    const r = loadControlsFolder(dir);
    expect(r.ok).toBe(true);
    expect(JSON.stringify(r.ok ? r.value : r.error)).not.toMatch(/SECRET|KEY=1|EXTRA-CONTENT|hidden/);
  });

  it('a missing folder, a file where the folder should be, and a missing file are named', () => {
    expect(problems(join(tmpdir(), 'caci-controls-nope-' + Date.now()))[0]).toContain('does not exist');
    const file = folder();
    writeFileSync(join(file, 'afile'), 'x');
    expect(problems(join(file, 'afile'))).toEqual([`the controls folder ${join(file, 'afile')} is not a folder`]);
    const files = validFiles();
    delete files['status/settings.json'];
    const dir = folder(files);
    expect(problems(dir)).toEqual([`status/settings.json: is missing in ${dir}`]);
  });

  it('a missing sub folder names every file in it', () => {
    const files = Object.fromEntries(Object.entries(validFiles()).filter(([n]) => !n.startsWith('status/')));
    const p = problems(folder(files));
    expect(p).toHaveLength(3);
    expect(p[0]).toContain('no folder "status"');
  });

  it('a link or a folder in place of a file is refused', () => {
    const dir = folder();
    rmSync(join(dir, 'status', 'frame.txt'));
    symlinkSync(join(dir, 'categorise', 'frame.txt'), join(dir, 'status', 'frame.txt'));
    expect(problems(dir)).toEqual(['status/frame.txt: is not an ordinary file']);
    rmSync(join(dir, 'status', 'frame.txt'));
    mkdirSync(join(dir, 'status', 'frame.txt'));
    expect(problems(dir)).toEqual(['status/frame.txt: is not an ordinary file']);
  });

  it('a link in place of a sub folder is refused, and a link to the folder itself too', () => {
    const dir = folder();
    const other = folder();
    rmSync(join(dir, 'status'), { recursive: true });
    symlinkSync(join(other, 'status'), join(dir, 'status'));
    expect(problems(dir).every((p) => p.includes('not an ordinary folder'))).toBe(true);
    const link = join(tmpdir(), `caci-controls-link-${Date.now()}`);
    symlinkSync(other, link);
    dirs.push(link);
    expect(problems(link)[0]).toContain('is not a folder');
  });

  it('an oversized file and bytes that are not UTF-8 are refused, and the exact size limit is accepted', () => {
    const files: Record<string, string | Buffer> = { ...validFiles() };
    files['status/frame.txt'] = Buffer.alloc(20_001, 'x');
    expect(problems(folder(files))).toEqual(['status/frame.txt: 20001 bytes, over the limit of 20000']);
    files['status/frame.txt'] = Buffer.from([0xff, 0xfe, 0x41]);
    expect(problems(folder(files))).toEqual(['status/frame.txt: is not valid UTF-8 text']);
    // exactly 20,000 bytes is read (and then refused by the template rules for its size, not by the loader)
    files['status/frame.txt'] = Buffer.alloc(20_000, 'x');
    expect(problems(folder(files))[0]).toContain('characters, over the limit of 16000');
  });

  it('passes the pure model\'s problems through, all at once', () => {
    const files = validFiles();
    files['categorise/system.txt'] = 'no id {{oops}}';
    files['status/settings.json'] = '{}';
    const p = problems(folder(files));
    expect(p.some((x) => x.startsWith('categorise/system.txt'))).toBe(true);
    expect(p.some((x) => x.startsWith('status/settings.json'))).toBe(true);
  });

  it('the default folder is the controls folder beside the code', () => {
    expect(defaultControlsDir().endsWith('/controls/')).toBe(true);
  });

  it('never throws, whatever the argument', () => {
    expect(loadControlsFolder(`${'x'.repeat(5000)}\0`).ok).toBe(false);
  });
});

describe('loading the pulse text (R-016 D21)', () => {
  const pulseIn = (content: string | Buffer | undefined): string => {
    const dir = mkdtempSync(join(tmpdir(), 'caci-pulse-'));
    dirs.push(dir);
    if (content !== undefined) writeFileSync(join(dir, 'pulse.txt'), content);
    return dir;
  };
  const bad = (dir: string): readonly string[] => {
    const r = loadPulseText(dir);
    if (r.ok) throw new Error('expected problems');
    return r.error;
  };

  it('reads the text, trimmed, and the shipped file is good', () => {
    expect(loadPulseText(pulseIn('  Provide a status update.\n\n'))).toEqual({ ok: true, value: 'Provide a status update.' });
    const shipped = loadPulseText(defaultControlsDir());
    expect(shipped.ok).toBe(true);
    if (shipped.ok) expect(shipped.value).toBe('What needs my attention this week? Keep it factual and brief, and say so plainly if nothing does.');
  });

  it('a missing file, a folder, a link, an empty file and blank text are each refused, naming the file', () => {
    expect(bad(pulseIn(undefined))[0]).toMatch(/^pulse\.txt: is missing/);
    const dir = pulseIn(undefined);
    mkdirSync(join(dir, 'pulse.txt'));
    expect(bad(dir)).toEqual(['pulse.txt: is not an ordinary file']);
    const linked = pulseIn(undefined);
    writeFileSync(join(linked, 'real.txt'), 'x');
    symlinkSync(join(linked, 'real.txt'), join(linked, 'pulse.txt'));
    expect(bad(linked)).toEqual(['pulse.txt: is not an ordinary file']);
    expect(bad(pulseIn(''))).toEqual(['pulse.txt: is empty']);
    expect(bad(pulseIn(' \n\t '))).toEqual(['pulse.txt: is empty']);
  });

  it('the limit is 500 characters counted as characters, exactly', () => {
    expect(MAX_PULSE_CHARS).toBe(500);
    expect(loadPulseText(pulseIn('x'.repeat(500))).ok).toBe(true);
    expect(loadPulseText(pulseIn('😀'.repeat(500))).ok).toBe(true);
    expect(bad(pulseIn('x'.repeat(501)))[0]).toContain('501 characters, over the limit of 500');
    expect(bad(pulseIn('x'.repeat(3000)))[0]).toContain('too long');
  });

  it('line breaks inside, control characters, separators and bytes that are not UTF-8 are refused', () => {
    for (const text of ['one\ntwo', 'a\u0000b', 'a\u001bb', 'a\u2028b', 'a\u2029b', 'a\ufeffb', 'a\u0085b']) expect(bad(pulseIn(text))[0], JSON.stringify(text)).toContain('one paragraph of plain text');
    expect(bad(pulseIn(Buffer.from([0xff, 0xfe, 0x41])))).toEqual(['pulse.txt: is not valid UTF-8 text']);
  });

  it('never throws, and quotes nothing from the file', () => {
    expect(bad('/no/such/folder')[0]).toMatch(/^pulse\.txt: is missing/);
    expect(bad(pulseIn('secret\nvalue')).join(' ')).not.toContain('secret');
  });
});

describe('loading the three check texts (R-018 D10)', () => {
  const checks = (files: Record<string, string | Buffer | undefined>): string => {
    const dir = mkdtempSync(join(tmpdir(), 'caci-checks-'));
    dirs.push(dir);
    for (const [name, content] of Object.entries(files)) if (content !== undefined) writeFileSync(join(dir, name), content);
    return dir;
  };
  const good = { 'pulse.txt': 'Week?\n', 'coming-up.txt': '  Month?  \n\n', 'long-range.txt': 'Year?' };
  const problems = (dir: string): readonly string[] => {
    const r = loadCheckTexts(dir);
    if (r.ok) throw new Error('expected a refusal');
    return r.error;
  };

  it('names the three files and checks', () => {
    expect(CHECK_FILES).toEqual({ pulse: 'pulse.txt', 'coming-up': 'coming-up.txt', 'long-range': 'long-range.txt' });
    expect(CHECK_NAMES).toEqual(['pulse', 'coming-up', 'long-range']);
  });

  it('reads the three texts trimmed, frozen, by name; the shipped folder is good', () => {
    const r = loadCheckTexts(checks(good));
    expect(r).toEqual({ ok: true, value: { pulse: 'Week?', 'coming-up': 'Month?', 'long-range': 'Year?' } });
    expect(r.ok && Object.isFrozen(r.value)).toBe(true);
    const shipped = loadCheckTexts(defaultControlsDir());
    expect(shipped.ok).toBe(true);
  });

  it('reports every bad file at once, each naming its file, and gives no texts for any', () => {
    expect(problems(checks({ 'pulse.txt': undefined, 'coming-up.txt': '', 'long-range.txt': 'a\nb' }))).toEqual([expect.stringMatching(/^pulse\.txt: is missing/), 'coming-up.txt: is empty', expect.stringContaining('long-range.txt: must be one paragraph')]);
    expect(problems(checks({ ...good, 'coming-up.txt': undefined }))).toEqual([expect.stringMatching(/^coming-up\.txt: is missing/)]);
    expect(problems(checks({ ...good, 'long-range.txt': 'x'.repeat(501) }))[0]).toContain('long-range.txt: 501 characters, over the limit of 500');
    expect(problems(checks({ ...good, 'long-range.txt': Buffer.from([0xff, 0xfe]) }))).toEqual(['long-range.txt: is not valid UTF-8 text']);
  });

  it('a file that is a folder or a link is refused, and a text never appears in a message', () => {
    const dir = checks({ ...good, 'coming-up.txt': undefined });
    mkdirSync(join(dir, 'coming-up.txt'));
    expect(problems(dir)).toEqual(['coming-up.txt: is not an ordinary file']);
    expect(problems(checks({ ...good, 'pulse.txt': 'secret\nvalue' })).join(' ')).not.toContain('secret');
  });

  it('loadPulseText still reads only the pulse file', () => {
    expect(loadPulseText(checks({ 'pulse.txt': 'Only this.' }))).toEqual({ ok: true, value: 'Only this.' });
  });
});

describe('loading the verbs file (R-025 D9)', () => {
  const withVerbs = (text: string | Buffer): string => {
    const dir = folder();
    writeFileSync(join(dir, 'verbs.json'), text);
    return dir;
  };
  it('reads the shipped file', () => {
    const r = loadVerbs(defaultControlsDir());
    expect(r.ok && r.value.list.map((v) => v.name)).toEqual(['clear', 'paid', 'done', 'remove']);
  });
  it('names the file when it is missing, not ordinary, too big, not UTF-8 or not valid', () => {
    const none = folder();
    expect(loadVerbs(none)).toEqual({ ok: false, error: [`verbs.json: is missing in ${none}`] });
    const asDir = folder();
    mkdirSync(join(asDir, 'verbs.json'));
    expect(loadVerbs(asDir)).toEqual({ ok: false, error: ['verbs.json: is not an ordinary file'] });
    const big = loadVerbs(withVerbs(' '.repeat(MAX_VERBS_BYTES + 1)));
    expect(!big.ok && big.error[0]).toContain('over the limit');
    const bad = loadVerbs(withVerbs(Buffer.from([0xff, 0xfe, 0x41])));
    expect(bad).toEqual({ ok: false, error: ['verbs.json: is not valid UTF-8 text'] });
    // a verb named after a quick command stops the start, naming the file (R-031 D20)
    const taken = loadVerbs(withVerbs('{"verbs":[{"name":"payments","effect":"clear","help":"Paid."}]}'));
    expect(!taken.ok && taken.error[0]).toContain('verbs.json: verb 1: the name "payments" is one of the quick commands');
    expect(loadVerbs(withVerbs('{"verbs":[]}'))).toEqual({ ok: false, error: ['verbs.json: "verbs" must not be empty'] });
  });
  it('does not follow a link', () => {
    const dir = folder();
    const target = join(dir, 'real.json');
    writeFileSync(target, readFileSync(join(defaultControlsDir(), 'verbs.json')));
    symlinkSync(target, join(dir, 'verbs.json'));
    expect(loadVerbs(dir)).toEqual({ ok: false, error: ['verbs.json: is not an ordinary file'] });
  });
});

describe('loading the models file (T-499)', () => {
  const load = (text: string) => {
    const dir = mkdtempSync(join(tmpdir(), 'caci-models-'));
    try {
      writeFileSync(join(dir, 'models.json'), text);
      return loadModels(dir);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };
  const other = { model: 'claude-opus-5-6', effort: 'high' };
  const both = (categorise: unknown) => JSON.stringify({ categorise, status: other });

  it('the shipped file loads: Opus 5.5 at medium effort for both jobs', () => {
    const shipped = { model: 'claude-opus-5-5', effort: 'medium' };
    expect(loadModels(defaultControlsDir())).toEqual({ ok: true, value: { categorise: shipped, status: shipped } });
  });

  it('effort is medium when left out, any of the five when given, and none for a model that takes none', () => {
    expect(load(both({ model: 'claude-opus-5-6' }))).toEqual({ ok: true, value: { categorise: { model: 'claude-opus-5-6', effort: 'medium' }, status: other } });
    for (const effort of ['low', 'medium', 'high', 'xhigh', 'max']) expect(load(both({ model: 'claude-opus-5-6', effort }))).toMatchObject({ ok: true, value: { categorise: { effort } } });
    for (const effort of ['Medium', 'none', '', 5, null]) expect(load(both({ model: 'claude-opus-5-6', effort })), String(effort)).toEqual({ ok: false, error: ['models.json: the "effort" of "categorise" must be one of low, medium, high, xhigh, max'] });
    const haiku = 'claude-haiku-4-5-20251001';
    expect(load(both({ model: haiku }))).toEqual({ ok: true, value: { categorise: { model: haiku }, status: other } });
    expect(load(both({ model: haiku, effort: 'low' }))).toEqual({ ok: false, error: [`models.json: "categorise": ${haiku} takes no "effort"; leave it out`] });
  });

  it.each(['opus-5.6', 'Claude Opus 5.6', 'claude-opus-5.6', 'claude-opus-5-6 ', 'claude', '', 'deep', 5, null, undefined])('refuses %j as a model, showing how one is written', (model) => {
    expect(load(both({ model }))).toEqual({ ok: false, error: ['models.json: the "model" of "categorise" must be a model id as Anthropic writes it, for example "claude-opus-5-6"'] });
  });

  it('a job left out, anything unknown and a file that is not an object are refused by name, all at once', () => {
    const like = 'like { "model": "claude-opus-5-6", "effort": "medium" }';
    expect(load(JSON.stringify({ filing: other, status: { ...other, speed: 1 } }))).toEqual({ ok: false, error: ['models.json: unknown field "filing" (known: categorise, status)', `models.json: "categorise" is missing, ${like}`, 'models.json: "status" has an unknown field "speed" (known: model, effort)'] });
    expect(load(both('claude-opus-5-6'))).toEqual({ ok: false, error: [`models.json: "categorise" must be an object, ${like}`] });
    for (const text of ['[]', 'null', '"x"']) expect(load(text)).toEqual({ ok: false, error: ['models.json: must be an object with "categorise" and "status"'] });
    expect(load('{')).toEqual({ ok: false, error: ['models.json: is not valid JSON'] });
    expect(load(`{${' '.repeat(2000)}}`)).toMatchObject({ ok: false, error: [expect.stringContaining('over the limit of 2000')] });
  });
});

describe('the doctor check of texts, verbs and models (R-025 D9, T-499)', () => {
  it('is good with the shipped folder and reports the problems of every file at once', () => {
    expect(loadOtherControls(defaultControlsDir()).ok).toBe(true);
    const dir = folder();
    for (const name of CHECK_NAMES) writeFileSync(join(dir, CHECK_FILES[name]), 'Fine.');
    expect(loadOtherControls(dir)).toEqual({ ok: false, error: [`verbs.json: is missing in ${dir}`, `models.json: is missing in ${dir}`] });
    writeFileSync(join(dir, 'models.json'), '{');
    writeFileSync(join(dir, 'verbs.json'), '{"verbs":[]}');
    writeFileSync(join(dir, 'pulse.txt'), '');
    const r = loadOtherControls(dir);
    expect(!r.ok && r.error).toEqual(['pulse.txt: is empty', 'verbs.json: "verbs" must not be empty', 'models.json: is not valid JSON']);
  });
});
