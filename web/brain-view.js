// The words on the Brain screen (R-007). Pure: no page access, so every sentence can be tested exactly.
// `brain-page.js` only puts them on the page.

import { kindText, TYPES } from './type-view.js';

export const EMPTY_BRAIN = 'Nothing is filed yet. Capture a note and approve it, and it will appear here.';
export const EMPTY_READ_ONLY = 'Nothing has been filed in this circle yet.';
export const EMPTY_CATEGORY = 'There are no items in this category.';
export const SHORTENED = 'Some of this was shortened because it was long.';
export const MORE_CATEGORIES = 'This item is filed under more categories than are shown here.';

const plural = (n, one, many) => `${n.toLocaleString('en-GB')} ${n === 1 ? one : many}`;
const text = (value) => (typeof value === 'string' ? value : '');

export const NO_CIRCLE_WAYS = 'You can go back to your own notes.';
export const LOST_CIRCLE_NOTE = 'Showing your own notes instead.';

/** Where a result came from, in words: the person's own notes or one circle (a circle without a name is just "a circle"). */
export function whereText(scope) {
  if (scope && scope.kind === 'circle') return `Circle "${text(scope.circleName) !== '' ? scope.circleName : 'unnamed'}"`;
  return 'My own notes';
}
const from = (where) => (where === undefined || where === '' ? '' : `, from ${where}`);

/** The words for an empty brain: no advice to capture where the person cannot. */
export function emptyText(browseKey, scopes) {
  const chosen = scopes.find((s) => s.key === browseKey);
  return chosen && chosen.scope.kind === 'circle' && chosen.canCapture === false ? EMPTY_READ_ONLY : EMPTY_BRAIN;
}

/** One sentence under the scope choice about what is being shown. */
export function scopeHint(browseKey, scopes) {
  if (browseKey === 'mine') return 'My Brain shows your own notes and the notes of every circle you are in. Each one says where it is.';
  const chosen = scopes.find((s) => s.key === browseKey);
  if (chosen && chosen.scope.kind === 'circle') return `Showing the circle "${chosen.label}": the notes added by its members.${chosen.canCapture ? '' : ' You can read it, but not add notes to it.'}`;
  return 'Showing only your own notes.';
}

/** What a row of the categories list says. The id is shown only when the category has no name. */
export function categoryRow(category, where) {
  const name = text(category.name) !== '' ? category.name : category.id;
  const count = category.itemCountCapped === true ? `at least ${plural(category.itemCount, 'item', 'items')}` : plural(category.itemCount, 'item', 'items');
  return Object.freeze({ name, count, where: where ?? '', label: `Open the category ${name}, ${count}${from(where)}` });
}

/** What a row of a category's items says: a title (else a name, else the id), the summary when there is one, and what kind of thing it is (R-031 D26). */
export function itemRow(item, where) {
  const data = item.data && typeof item.data === 'object' ? item.data : {};
  const title = text(data.title) !== '' ? data.title : text(data.name) !== '' ? data.name : item.id;
  const summary = text(data.summary);
  return Object.freeze({ title, summary, kind: kindText(data, item.dataTruncated === true), shortened: item.dataTruncated === true ? SHORTENED : '', where: where ?? '', label: `Open the item ${title}${from(where)}` });
}

/**
 * For a fact a later fact replaced (R-027 D10), one plain line saying so, or '' for a current one: "Superseded on 8 Feb 2027 by a
 * newer fact (note-…). Answers and searches use the newer one."
 */
export function supersededText(data) {
  if (!data || typeof data !== 'object' || data.state !== 'superseded') return '';
  const at = typeof data.supersededAt === 'number' && Number.isFinite(data.supersededAt) ? new Date(data.supersededAt) : null;
  const day = at === null || Number.isNaN(at.getTime()) ? '' : ` on ${at.toISOString().slice(0, 10)}`;
  const by = typeof data.supersededBy === 'string' && data.supersededBy !== '' ? ` (${data.supersededBy})` : '';
  return `This is an earlier version: superseded${day} by a newer fact${by}. Answers and searches use the newer one.`;
}

/** For a fact closed for everyone (R-031 D12), one plain line saying so, or '' for any other: "Closed for everyone on 2027-02-08. Settled by note-….". */
export function closedText(data) {
  if (!data || typeof data !== 'object' || data.state !== 'closed') return '';
  const at = typeof data.closedAt === 'number' && Number.isFinite(data.closedAt) ? new Date(data.closedAt) : null;
  const day = at === null || Number.isNaN(at.getTime()) ? '' : ` on ${at.toISOString().slice(0, 10)}`;
  return `Closed for everyone${day}.${typeof data.settledBy === 'string' && data.settledBy !== '' ? ` Settled by ${data.settledBy}.` : ''}`;
}

/** The data of one item as `key: value` rows, in the order it has them; anything that is not text is shown as JSON. The type and a closing are said in words elsewhere (`kindText`, `closedText`), so they are not repeated. */
export function dataEntries(data) {
  if (!data || typeof data !== 'object') return [];
  return Object.entries(data).filter(([key, value]) => !(key === 'type' && TYPES.includes(value)) && !(key === 'open' && typeof value === 'boolean') && !(data.state === 'closed' && ['state', 'closedAt', 'settledBy'].includes(key))).map(([key, value]) => Object.freeze({ key, value: typeof value === 'string' ? value : JSON.stringify(value) ?? '' }));
}

/** One category an item is filed under. */
export function itemCategoryRow(category, where) {
  const name = text(category.name) !== '' ? category.name : category.id;
  return Object.freeze({ name, weight: `weight ${category.weight}`, where: where ?? '', label: `Open the category ${name}${from(where)}` });
}
