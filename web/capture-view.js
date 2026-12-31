// The words on the capture screen (R-007). Pure: no page access, so every sentence can be tested exactly.
// `capture-page.js` only puts them on the page.

import { maySettleLines } from './closing-view.js';
import { NOTE_MAX } from './notes-client.js';
import { formatDate } from './circles-view.js';

export const MODE_WORDS = Object.freeze({
  demo: 'Filed by the free demo model: nothing leaves this machine.',
  anthropic: "Filed by Anthropic's model: your note and the names of your categories are sent to Anthropic and are not anonymised.",
});
/**
 * What a person is told before and while a note goes into a circle's brain (R-009): who will see it, that it cannot be
 * taken back, and, when a real model files it, where the note goes. `name` is the circle's name as the service gave it.
 */
export function circleNotice(name, mode, individual = false) {
  const circle = typeof name === 'string' && name !== '' ? `"${name}"` : 'this circle';
  const seen = individual
    ? `This note will be added to the circle ${circle}, where members see only their own entries. You choose who will see each fact before it is written, and it cannot be taken back once approved.`
    : `This note will be added to the circle ${circle}. Everyone in the circle can read it, and it cannot be taken back once approved.`;
  return mode === 'anthropic' ? `${seen} The note and the names of the circle's categories are sent to Anthropic and are not anonymised.` : seen;
}
/** Where a proposal will be written, in words (the preview and the outcome). */
export const scopeLine = (scope) => (scope && scope.kind === 'circle' ? `Goes to the circle "${typeof scope.circleName === 'string' && scope.circleName !== '' ? scope.circleName : 'this circle'}".` : 'Goes to your own notes.');
/** The notice that belongs to a scope: a circle's (who can read, cannot be taken back) or the personal one. */
export const scopeNotice = (scope, mode, individual = false) => (scope && scope.kind === 'circle' ? circleNotice(scope.circleName, mode, individual) : PERSONAL_NOTICE);
/** The circles the person can read but may not add notes to, in one sentence (nothing when there are none). */
export function readOnlyLine(scopes) {
  const names = scopes.filter((s) => s.scope.kind === 'circle' && s.canCapture === false).map((s) => `"${s.label}"`);
  return names.length === 0 ? '' : `You can read, but not add notes to: ${names.join(', ')}.`;
}
export const PERSONAL_NOTICE = 'This note will be added to your own notes. Only you can read it.';
export const MODE_UNKNOWN = 'Could not tell which model files your notes.';
export const MODE_LOADING = 'Checking which model files your notes…';
export const REJECTED_WORDS = 'Rejected. Nothing was written.';

/** The notice about which model files the note, from the mode state of the capture session. */
export function modeNotice(mode) {
  if (mode && mode.status === 'known' && Object.hasOwn(MODE_WORDS, mode.value)) return MODE_WORDS[mode.value];
  if (mode && mode.status === 'loading') return MODE_LOADING;
  return MODE_UNKNOWN;
}

/** The notice on a preview: the mode the proposal itself carries. */
export const previewNotice = (proposal) => (proposal && Object.hasOwn(MODE_WORDS, proposal.mode) ? MODE_WORDS[proposal.mode] : MODE_UNKNOWN);

/** "12 / 8,000". */
export const countText = (length) => `${Math.max(0, Number.isSafeInteger(length) ? length : 0).toLocaleString('en-GB')} / ${NOTE_MAX.toLocaleString('en-GB')}`;

/** A time as `YYYY-MM-DD HH:MM UTC`, or nothing for a value that is not a time. */
export function formatTime(ms) {
  const day = formatDate(ms);
  if (day === '') return '';
  return `${day} ${new Date(ms).toISOString().slice(11, 16)} UTC`;
}
export const expiresText = (ms) => {
  const when = formatTime(ms);
  return when === '' ? '' : `Expires ${when}. After that it is forgotten and nothing is written.`;
};

const titleOf = (data) => {
  if (!data || typeof data !== 'object') return '';
  const t = typeof data.title === 'string' && data.title !== '' ? data.title : typeof data.name === 'string' ? data.name : '';
  return t === '' ? '' : ` "${t}"`;
};

/** One operation in words, as the person would be approving it. */
export function opText(op) {
  if (op.op === 'deleteNode') return `Remove ${op.partition === 'item' ? 'note' : 'category'} ${op.id}`;
  if (op.op === 'link') return `Link item ${op.item} to category ${op.category}${typeof op.weight === 'number' ? ` (weight ${op.weight})` : ''}`;
  // a replaced note is kept, marked as an earlier version (R-027 D9)
  if (op.partition === 'item' && op.data && typeof op.data === 'object' && op.data.state === 'superseded') return `Keep note ${op.id} as an earlier version`;
  return `${op.partition === 'item' ? 'Add or update item' : 'Add or update category'} ${op.id}${titleOf(op.data)}`;
}

/** The facts a note would add, one line each, when it adds more than one (R-015). Empty for a note of one fact. */
export function factLines(summary) {
  const facts = Array.isArray(summary.facts) ? summary.facts : [];
  if (facts.length < 2) return [];
  return [`This note adds ${facts.length} facts:`, ...facts.map((f) => `${f.title !== '' ? f.title : f.id}${f.summary === '' ? '' : `: ${f.summary}`}`)];
}

/**
 * The date the model read for each fact that has one (R-028 D12), so a person checks it before approving: `Date: Water bill, 1 Feb
 * 2027 (due)`. Empty when no fact is dated. The month links behind it are never shown.
 */
export function dateLines(summary) {
  const facts = Array.isArray(summary.facts) ? summary.facts : [];
  return facts.filter((f) => typeof f.date === 'string' && f.date !== '').map((f) => `Date: ${f.title !== '' ? f.title : f.id}, ${f.date}`);
}

/** What a replaced fact held that nothing in the note says again (R-015, T-453): "7pm, £8", or nothing. */
const dropsOf = (r) => (Array.isArray(r.drops) ? r.drops.join(', ') : '');
/** Whether approving would drop a time, a price or a phone number: the everyday chat then stops at the preview. */
export const dropsSomething = (summary) => (Array.isArray(summary.removed) ? summary.removed : []).some((r) => dropsOf(r) !== '');

/** The notes a proposal would remove, one line each (and one for what that would drop), in the person's words (R-014). Empty when it replaces nothing. */
export function replaceLines(summary) {
  const removed = Array.isArray(summary.removed) ? summary.removed : [];
  return removed.flatMap((r) => {
    const name = r.title !== '' ? r.title : r.id;
    const line = `This note replaces: ${name}${r.summary === '' ? '' : ` (${r.summary})`}. The old note will be kept as an earlier version when you approve.`;
    return dropsOf(r) === '' ? [line] : [line, `This drops: ${dropsOf(r)}. To keep it, add it to your note and send it again.`];
  });
}

/**
 * The lines of the everyday chat's preview: the facts it would record (unless they are listed above it, with who will see them, which
 * time they are about or what kind of thing they are), their dates, what it replaces and would drop, and any conflict, with how to use the note's value instead.
 */
export function chatPreviewLines(proposal) {
  const listed = (proposal.audiences ?? []).length > 0 || (proposal.editions ?? []).length > 0 || (proposal.types ?? []).length > 0;
  const facts = listed ? [] : (proposal.summary.facts ?? []).map((f) => `This note records: ${f.summary !== '' ? f.summary : f.title !== '' ? f.title : f.id}`);
  const conflicts = (proposal.conflicts ?? []).map((c) => `${conflictText(c)} Approving keeps what the brain holds; to use this note's, discard it and send it again starting with !`);
  return [...facts, ...dateLines(proposal.summary), ...replaceLines(proposal.summary), ...conflicts, ...maySettleLines(proposal)];
}

/** The lines under "Be careful": problems first (approving may be refused), then notes. */
export const problemLines = (summary) => summary.problems.map((p) => `Problem: ${p}`);
export const noteLines = (summary) => summary.notes.map((n) => `Note: ${n}`);

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

/** What was written, in one sentence. */
export function writtenText(outcome) {
  const s = outcome.summary;
  const parts = [];
  if (s.newItems.length > 0) parts.push(plural(s.newItems.length, 'new item', 'new items'));
  if (s.updatedItems.length > 0) parts.push(plural(s.updatedItems.length, 'updated item', 'updated items'));
  if (s.newCategories.length > 0) parts.push(plural(s.newCategories.length, 'new category', 'new categories'));
  if (s.updatedCategories.length > 0) parts.push(plural(s.updatedCategories.length, 'updated category', 'updated categories'));
  if (s.reusedCategories.length > 0) parts.push(plural(s.reusedCategories.length, 'category reused', 'categories reused'));
  if (s.newLinks.length > 0) parts.push(plural(s.newLinks.length, 'link', 'links'));
  const gone = Array.isArray(s.removed) ? s.removed.length : 0;
  const tidied = Array.isArray(outcome.tidied) ? outcome.tidied.length : 0;
  // since R-027 a replaced note is kept as an earlier version (D9); a tidy only follows a delete
  if (gone > 0) parts.push(`kept ${plural(gone, 'old note', 'old notes')} as ${gone === 1 ? 'an earlier version' : 'earlier versions'}`);
  const closed = Array.isArray(outcome.closed) ? outcome.closed.length : 0;
  if (closed > 0) parts.push(`closed ${plural(closed, 'fact', 'facts')}`); // R-031 D14
  if (tidied > 0) parts.push(`removed ${plural(tidied, 'empty category', 'empty categories')}`);
  const where = outcome.scope && outcome.scope.kind === 'circle' ? ` Added to the circle "${typeof outcome.scope.circleName === 'string' && outcome.scope.circleName !== '' ? outcome.scope.circleName : 'this circle'}".` : '';
  return `Written: ${plural(outcome.applied, 'operation', 'operations')}${parts.length === 0 ? '' : ` (${parts.join(', ')})`}.${where}`;
}

/** The sentence for the outcome of a proposal. */
export function outcomeText(outcome) {
  if (outcome.kind === 'written') return writtenText(outcome);
  if (outcome.kind === 'rejected') return REJECTED_WORDS;
  return typeof outcome.message === 'string' && outcome.message !== '' ? outcome.message : 'That proposal is gone or has expired. Make it again.';
}

/** A refusal in words, with the wait when the service gave one. */
export function withWait(message, seconds) {
  return Number.isSafeInteger(seconds) && seconds > 0 ? `${message} Try again in ${seconds} ${seconds === 1 ? 'second' : 'seconds'}.` : message;
}

/**
 * One conflict in plain words (R-027 D14): "The brain holds: Start 9am (confirmed). This note says: Start is 8am (an earlier
 * value)." Approving keeps the brain's value unless the person chooses the note's.
 */
export function conflictText(c) {
  const said = (f) => (f.summary !== '' ? f.summary : f.title).replace(/[.]+$/u, '');
  return `The brain holds: ${said(c.current)}${c.kind === 'confirmed' ? ' (confirmed)' : ''}. This note says: ${said(c.proposed)}${c.kind === 'restates' ? ' (an earlier value)' : ''}.`;
}

/** The words on a conflict's choice button, saying which value approving will write for it. */
export const conflictChoiceText = (useNew) => (useNew ? 'Will use the note\'s value (choose to keep the brain\'s)' : 'Will keep the brain\'s value (choose to use the note\'s)');

/** The sentence above the conflicts. */
export const CONFLICTS_HINT = 'This note disagrees with what the brain already holds. Approving keeps the brain\'s value unless you choose the note\'s for a conflict.';

