// What kind of thing each new fact is (R-031 D7, D16), for the previews of both apps and the chat's receipt: the choices on offer, the
// words, and the rows. The rows are cloned from the page's templates and everything in them is text. Nothing is decided here: filing gave
// each fact its type, the person may say otherwise, and only what they changed is sent.

export const TYPE_HINT = 'Check what kind of thing each fact is, so it is in the right list. Anything else is a note.';
/** The five types. A payment is two choices here, as only one that is still to be paid is open (D11). */
export const TYPES = Object.freeze(['note', 'task', 'question', 'event', 'payment']);
const OPTIONS = Object.freeze([
  { value: 'note', label: 'Note' },
  { value: 'task', label: 'Task: something to do' },
  { value: 'question', label: 'Question: needs an answer' },
  { value: 'event', label: 'Event: happens at a time' },
  { value: 'payment-open', label: 'Payment: to be paid' },
  { value: 'payment', label: 'Payment: already paid' },
].map(Object.freeze));

/** What to send for a choice: a type, and for a payment whether it is still to be paid. */
export const typeOfValue = (value) => (value === 'payment-open' ? { type: 'payment', open: true } : { type: value });

/** The value of the choice a fact has now. */
export const typeValue = (t) => (t.type === 'payment' && t.open === true ? 'payment-open' : t.type);

/** What to send for the facts whose choice is not the one they came with. `chosen` maps a fact's number to a value. */
export function changedTypes(types, chosen) {
  return types.flatMap((t) => {
    const value = chosen.get(t.fact);
    if (value === undefined || value === typeValue(t)) return [];
    return [{ fact: t.fact, ...typeOfValue(value) }];
  });
}

/** Fills a choice with the types, `value` chosen. */
export function fillTypeSelect(select, optionTemplate, value) {
  select.replaceChildren(
    ...OPTIONS.map((o) => {
      const option = optionTemplate.content.firstElementChild.cloneNode(true);
      option.value = o.value;
      option.textContent = o.label;
      return option;
    }),
  );
  select.value = value;
}

const factText = (t) => t.summary || t.title || `Fact ${t.fact}`;

/** The rows, one for each fact: what it says, and the choice of type. `onChange(fact, value)` is told of a change. */
export function typeRows({ rowTemplate, optionTemplate, types, chosen, busy, onChange }) {
  const slot = (row, name) => {
    const found = row.querySelector(`[data-slot="${name}"]`);
    if (!found) throw new Error(`a row template has no slot "${name}"`);
    return found;
  };
  return types.map((t) => {
    const row = rowTemplate.content.firstElementChild.cloneNode(true);
    slot(row, 'text').textContent = factText(t);
    const select = slot(row, 'type');
    select.setAttribute('aria-label', `What kind of thing: ${[...factText(t)].slice(0, 80).join('')}`);
    fillTypeSelect(select, optionTemplate, chosen.get(t.fact) ?? typeValue(t));
    select.disabled = busy;
    select.addEventListener('change', () => onChange(t.fact, select.value));
    return row;
  });
}

/** A recorded fact's type in one or two words, or nothing for a note. */
export const typeWords = (f) => (f.type === undefined || f.type === 'note' ? '' : f.type === 'payment' && f.open === true ? 'to be paid' : f.type);

/** What a closed fact is: a question is answered, anything else is done; and in a circle that is so for everyone (R-031 D12). */
export const closedWords = (fact) => `${fact.type === 'question' ? 'Answered' : 'Done'}${fact.scope.kind === 'personal' ? '' : ', for everyone'}`;

/** What a fact is once its type was changed, as the end of a sentence: "now a task". */
export const typeSaid = (f) => ({ note: 'a note', task: 'a task', question: 'a question', event: 'an event', payment: f.open === true ? 'a payment to be paid' : 'a payment already paid' })[f.type];

/**
 * What kind of thing a filed fact is, from its data, for the Brain page: "Task", "Payment, to be paid". An earlier version says nothing of
 * being paid, and data that was cut away entirely says nothing at all, as its type is not known.
 */
export function kindText(data, truncated = false) {
  if (!data || typeof data !== 'object' || (truncated && Object.keys(data).length === 0)) return '';
  const type = TYPES.includes(data.type) ? data.type : 'note';
  const name = `${type[0].toUpperCase()}${type.slice(1)}`;
  if (data.state === 'closed') return `${name}, closed`;
  return type !== 'payment' || data.state !== undefined ? name : `${name}, ${data.open === true ? 'to be paid' : 'already paid'}`;
}

const COUNTED = Object.freeze([['task', 'task', 'tasks'], ['question', 'question', 'questions'], ['event', 'event', 'events'], ['payment-open', 'payment to be paid', 'payments to be paid'], ['payment', 'payment', 'payments'], ['note', 'note', 'notes']]);
/** What was filed, counted by type: "2 tasks, 1 event and 1 note". Nothing when every fact is a note, so a plain note reads as before. */
export function countedTypes(facts) {
  const values = facts.map((f) => typeValue({ type: f.type ?? 'note', open: f.open }));
  if (values.every((v) => v === 'note')) return '';
  const parts = COUNTED.flatMap(([value, one, many]) => {
    const n = values.filter((v) => v === value).length;
    return n === 0 ? [] : [`${n} ${n === 1 ? one : many}`];
  });
  return parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`;
}
