// The page of the time tool: shows the app's time and moves it. Everything from the server is set as text.
const $ = (id) => document.getElementById(id);
const words = new Intl.DateTimeFormat('en-GB', { dateStyle: 'full', timeStyle: 'short' });
const buttons = [...document.querySelectorAll('button')];

function problem(message) {
  $('problem').textContent = message;
  $('problem').hidden = message === '';
}
let shown = '';
function show(state) {
  const text = words.format(state.now);
  if (text !== shown) $('now').textContent = shown = text;
  $('app').href = state.appUrl;
}
async function ask(body) {
  const init = body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) };
  try {
    const r = await fetch('/api/time', init);
    const json = await r.json();
    if (r.ok) show(json);
    problem(r.ok ? '' : json.error);
  } catch {
    problem('The tool is not answering: is it still running?');
  }
}
async function move(body) {
  for (const b of buttons) b.disabled = true;
  await ask(body);
  for (const b of buttons) b.disabled = false;
}
for (const b of buttons.filter((x) => x.dataset.step)) {
  b.addEventListener('click', async () => {
    await move({ step: b.dataset.step });
    b.focus();
  });
}
$('to-date').addEventListener('submit', (event) => {
  event.preventDefault();
  void move({ date: $('date').value });
});
window.addEventListener('focus', () => void ask()); // back from the app: the time has gone on meanwhile
await ask();
