// What a note settles (R-031 D13 to D15), for the previews of both apps and the chat's receipt: the ticked rows of what approving closes, and
// the words for someone who may not close it. Everything is text. The service decides what is closed, and checks who may; only what the
// person unticked is sent.

const said = (c) => (c.summary !== '' ? c.summary : c.title).replace(/\s+/g, ' ').trim().replace(/[.]+$/u, '');

export const closingText = (c) => `This closes: ${said(c)}${c.onlyWithNew === true ? ' (only if this note\'s value is used, below)' : ''}`;
export const maySettleText = (c) => `This may settle: ${said(c)}. An owner or manager can mark it done.`;
export const maySettleLines = (proposal) => (proposal.maySettle ?? []).map(maySettleText);
export const closedText = (c) => `Closed: ${said(c)}`;

/** The rows, one for each fact approving would close, ticked unless `leftOpen` has its number. `onChange(closing, close)` is told of a change. */
export function closingRows({ rowTemplate, closes, leftOpen, busy, onChange }) {
  const slot = (row, name) => {
    const found = row.querySelector(`[data-slot="${name}"]`);
    if (!found) throw new Error(`a row template has no slot "${name}"`);
    return found;
  };
  return closes.map((c) => {
    const row = rowTemplate.content.firstElementChild.cloneNode(true);
    slot(row, 'text').textContent = closingText(c);
    const tick = slot(row, 'close');
    tick.checked = !leftOpen.has(c.closing);
    tick.disabled = busy;
    tick.addEventListener('change', () => onChange(c.closing, tick.checked === true));
    return row;
  });
}

/** Keeps the numbers of the closings the person unticked. */
export const setLeftOpen = (leftOpen, closing, close) => void (close ? leftOpen.delete(closing) : leftOpen.add(closing));

/** What to send: the numbers to leave open, in order. */
export const leaveOpenOf = (leftOpen) => [...leftOpen].sort((a, b) => a - b);
