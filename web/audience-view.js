// Who will see each new fact of a note (R-030 D13), for the previews of both apps: the choices on offer, the words, and the rows. The rows
// are cloned from the page's templates and everything in them is text. Nothing is decided here: the service marked each fact, the person
// may say otherwise, and only what they changed is sent.

export const AUDIENCE_HINT = 'Check who will see each fact before you approve it. The owners and managers see all of them.';
export const PREVIEW_CHANGED = 'What this note replaces, closes or disagrees with has changed. Nothing has been written: read it again, then approve.';

/** The value of the choice a fact has now. */
export const valueOf = (a) => (a.audience === 'entry' ? `entry:${a.entry.handle}` : a.audience);

/**
 * What can be chosen for a fact: everyone, only the organisers, each entry of the circle, and a new entry when the note names someone who
 * has none. `entries` may be missing (they could not be read): the one the fact has now is always there.
 */
export function optionsFor(a, entries = []) {
  const known = new Map(entries.map((e) => [e.handle, e.name]));
  if (a.audience === 'entry') known.set(a.entry.handle, known.get(a.entry.handle) ?? a.entry.name);
  return [
    { value: 'everyone', label: 'Everyone in the circle' },
    { value: 'organisers', label: 'Only the organisers' },
    ...[...known].map(([handle, name]) => ({ value: `entry:${handle}`, label: `${name} and the organisers` })),
    ...(a.unknownName === undefined ? [] : [{ value: 'new', label: `${a.unknownName} (a new entry) and the organisers` }]),
  ];
}

/** Why a fact is for the organisers when the note did not say so, or nothing. */
export function whyText(a) {
  if (a.unknownName !== undefined) return `No entry is called "${a.unknownName}", so only the organisers will see this unless you make one.`;
  if (a.names !== undefined && a.names.length > 0) return `Kept to the organisers because it names ${a.names.join(', ')}.`;
  return '';
}

/** What to send for the facts whose choice is not the one they came with. `chosen` maps a fact's number to a value. */
export function changedAudiences(audiences, chosen) {
  return audiences.flatMap((a) => {
    const value = chosen.get(a.fact);
    if (value === undefined || value === valueOf(a)) return [];
    if (value === 'new') return a.unknownName === undefined ? [] : [{ fact: a.fact, audience: 'entry', name: a.unknownName }];
    return value.startsWith('entry:') ? [{ fact: a.fact, audience: 'entry', entry: value.slice('entry:'.length) }] : [{ fact: a.fact, audience: value }];
  });
}

const factText = (a) => a.summary || a.title || `Fact ${a.fact}`;

/** The rows, one for each fact: what it says, the choice, and why it was held back. `onChange(fact, value)` is told of a change. */
export function audienceRows({ rowTemplate, optionTemplate, audiences, entries, chosen, busy, onChange }) {
  const slot = (row, name) => {
    const found = row.querySelector(`[data-slot="${name}"]`);
    if (!found) throw new Error(`a row template has no slot "${name}"`);
    return found;
  };
  return audiences.map((a) => {
    const row = rowTemplate.content.firstElementChild.cloneNode(true);
    slot(row, 'text').textContent = factText(a);
    const select = slot(row, 'who');
    select.setAttribute('aria-label', `Who will see: ${[...factText(a)].slice(0, 80).join('')}`);
    select.replaceChildren(
      ...optionsFor(a, entries).map((o) => {
        const option = optionTemplate.content.firstElementChild.cloneNode(true);
        option.value = o.value;
        option.textContent = o.label;
        return option;
      }),
    );
    select.value = chosen.get(a.fact) ?? valueOf(a);
    select.disabled = busy;
    select.addEventListener('change', () => onChange(a.fact, select.value));
    const why = slot(row, 'why');
    why.textContent = whyText(a);
    why.hidden = why.textContent === '';
    return row;
  });
}
