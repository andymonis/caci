// Each new fact's level in a circle that repeats (R-029 D5, D7), for the previews of both apps: the choices on offer, the words, the
// rows, and an edition the note would start. The rows are cloned from the page's templates and everything in them is text. Nothing is
// decided here: the service gave each fact its level, the person may say otherwise, and only what they changed is sent.

export const EDITION_HINT = 'Check which time each fact is about before you approve it: "Every time" for what holds until it is changed, or one edition for what is about that one only.';

const MONTHS = Object.freeze(['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']);
const DAYS = Object.freeze(['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']);

/** An edition's label in words: "The 2028 edition", "March 2027", "The one on Thursday 28 January 2027". */
export function editionWords(label) {
  if (/^\d{4}$/.test(label)) return `The ${label} edition`;
  if (/^\d{4}-\d{2}$/.test(label)) return `${MONTHS[Number(label.slice(5, 7)) - 1] ?? label} ${label.slice(0, 4)}`;
  const d = new Date(`${label}T12:00:00Z`);
  return Number.isNaN(d.getTime()) ? label : `The one on ${DAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

/** The value of the choice a fact has now. */
export const levelValue = (e) => (e.standing === true ? 'standing' : `edition:${e.edition}`);

/** What can be chosen for a fact: every time, or each edition the service offers (the one it has now always among them). */
export function levelOptions(e, offered = []) {
  const labels = [...new Set([...offered, ...(e.edition === undefined ? [] : [e.edition])])].sort();
  return [
    { value: 'standing', label: e.standing === true && e.from !== undefined ? `Every time, from ${editionWords(e.from).replace(/^The one on /, '')}` : 'Every time' },
    ...labels.map((label) => ({ value: `edition:${label}`, label: `${editionWords(label)}${label === e.edition && e.assumed === true ? " (from the note's date)" : ''}` })),
  ];
}

/** Why the level is what it is, when the note did not say. */
export const levelWhy = (e) => (e.assumed === true ? 'The note does not say which one, so it was worked out from when the note was made.' : '');

/**
 * The edition each fact will have when approved: what the person chose, else what it came with; a fact on an edition they chose not to
 * start goes to `fallback`, the latest the circle has.
 */
function finalValue(e, chosen, declined, fallback) {
  const value = chosen.get(e.fact) ?? levelValue(e);
  return value.startsWith('edition:') && declined.has(value.slice('edition:'.length)) && fallback !== undefined ? `edition:${fallback}` : value;
}

/**
 * What to send on approving (R-029 D5, D15): the facts whose level is not the one they came with, and a date for each edition still
 * started that was given one. `declined` holds the editions the person chose not to start; `dates` maps an edition to its date.
 */
export function changedEditions(editions, chosen, declined = new Set(), dates = new Map(), newEditions = [], fallback = undefined) {
  const levels = editions.flatMap((e) => {
    const value = finalValue(e, chosen, declined, fallback);
    if (value === levelValue(e)) return [];
    return value === 'standing' ? [{ fact: e.fact, standing: true }] : [{ fact: e.fact, edition: value.slice('edition:'.length) }];
  });
  const needed = new Set(editions.map((e) => finalValue(e, chosen, declined, fallback)).filter((v) => v.startsWith('edition:')).map((v) => v.slice('edition:'.length)));
  const started = newEditions.filter((label) => needed.has(label) && typeof dates.get(label) === 'string' && dates.get(label) !== '').map((label) => ({ edition: label, date: dates.get(label) }));
  return { editions: levels, newEditions: started };
}

/** The latest edition the circle has (offered and not new): where the facts of an edition not started go. */
export const latestKnown = (offered = [], newEditions = []) => [...offered].filter((l) => !newEditions.includes(l)).sort().at(-1);

const factText = (e) => e.summary || e.title || `Fact ${e.fact}`;

/** The rows, one for each fact: what it says, the choice of level, and why it is what it is. `onChange(fact, value)` is told of a change. */
export function levelRows({ rowTemplate, optionTemplate, editions, offered, chosen, busy, onChange }) {
  const slot = (row, name) => {
    const found = row.querySelector(`[data-slot="${name}"]`);
    if (!found) throw new Error(`a row template has no slot "${name}"`);
    return found;
  };
  return editions.map((e) => {
    const row = rowTemplate.content.firstElementChild.cloneNode(true);
    slot(row, 'text').textContent = factText(e);
    const select = slot(row, 'level');
    select.setAttribute('aria-label', `Which time: ${[...factText(e)].slice(0, 80).join('')}`);
    select.replaceChildren(
      ...levelOptions(e, offered).map((o) => {
        const option = optionTemplate.content.firstElementChild.cloneNode(true);
        option.value = o.value;
        option.textContent = o.label;
        return option;
      }),
    );
    select.value = chosen.get(e.fact) ?? levelValue(e);
    select.disabled = busy;
    select.addEventListener('change', () => onChange(e.fact, select.value));
    const why = slot(row, 'why');
    why.textContent = levelWhy(e);
    why.hidden = why.textContent === '';
    return row;
  });
}

/**
 * One row for each edition approving would start (ED-AC-09): a box to start it, ticked, which can be unticked when the circle has an
 * edition to keep its facts in instead, and its date, optional. `onStart(label, yes)` and `onDate(label, value)` are told of changes.
 */
export function newEditionRows({ rowTemplate, newEditions, canDecline, declined, dates, busy, onStart, onDate }) {
  const slot = (row, name) => {
    const found = row.querySelector(`[data-slot="${name}"]`);
    if (!found) throw new Error(`a row template has no slot "${name}"`);
    return found;
  };
  return newEditions.map((label) => {
    const row = rowTemplate.content.firstElementChild.cloneNode(true);
    slot(row, 'startText').textContent = `Start ${editionWords(label).replace(/^The/, 'the')}`;
    const start = slot(row, 'start');
    start.checked = !declined.has(label);
    start.disabled = busy || !canDecline;
    start.addEventListener('change', () => onStart(label, start.checked === true));
    const date = slot(row, 'date');
    date.value = dates.get(label) ?? '';
    date.disabled = busy || declined.has(label);
    date.setAttribute('aria-label', `Date of ${editionWords(label).replace(/^The/, 'the')} (optional)`);
    date.addEventListener('change', () => onDate(label, date.value));
    return row;
  });
}
