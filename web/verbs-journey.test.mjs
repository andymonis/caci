import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { startService } from '../src/service/service.ts';
import { createCirclesClient } from './circles-client.js';
import { fakePage, fill, waitFor } from './fake-page.test-util.mjs';
import { createLedgerClient } from './ledger-client.js';
import { createNotesClient } from './notes-client.js';
import { userHooks } from './user-hooks.js';
import { browserFetch, PW } from './sharing-world.test-util.mjs';
import { mountUser } from './user-mount.js';

// The everyday app (R-016) through its own page code against the real service: real SQLite files, real HTTP, real sessions and the
// free demo model. Each person has their own page (built from the real user.html) on their own cookie jar.

let dir;
let service;
afterEach(async () => {
  await service?.close();
  if (dir) rmSync(dir, { recursive: true, force: true });
  service = undefined;
});
async function boot() {
  dir = mkdtempSync(join(tmpdir(), 'caci-user-app-'));
  service = await startService({ port: 0, bind: '127.0.0.1', dataDir: dir, allowRegistration: true, cookieSecure: false, trustedProxies: 1, allowInsecure: false, llm: 'demo', proposalsPerHour: 30, maxPendingPerUser: 10, maxCirclesPerUser: 20, maxMembersPerCircle: 50, invitationDays: 7, maxBrainScopes: 25, statusPerHour: 20, sessionIdleDays: 7, sessionDays: 30, agentAccess: false, joinLinks: false });
}

function browser(fetchFn = browserFetch(service.port), hash = '') {
  const page = fakePage('user.html');
  let current = hash;
  const listeners = [];
  const env = { getHash: () => current, setHash: (h) => { current = h; for (const l of listeners) l(); }, onHashChange: (fn) => listeners.push(fn) };
  mountUser(page.document, fetchFn, env, (context) => userHooks(page.document, fetchFn, context));
  return { page, fetchFn, go: (h) => env.setHash(h) };
}
const el = (b, id) => b.page.el(id);
const signedIn = (b) => !el(b, 'screen-signed-in').hidden;
const idle = (b) => signedIn(b) && !el(b, 'update-send').disabled;

async function register(b, username, displayName) {
  await waitFor(() => !el(b, 'screen-signed-out').hidden, 'the sign-in form');
  el(b, 'show-register').fire('click');
  fill(b.page, 'register', { username, displayName, email: '', password: PW });
  el(b, 'register-form').fire('submit');
  await waitFor(() => idle(b), 'Home after registering');
}
const cthread = (b) => el(b, 'circle-thread').children.map((row) => ({ cls: row.getAttribute('class'), text: row.querySelector('[data-slot="text"]').textContent, lines: row.querySelector('[data-slot="lines"]').children.map((l) => l.querySelector('[data-slot="text"]').textContent) }));
const circleReady = (b) => !el(b, 'view-circle').hidden && el(b, 'circle-heading').textContent !== '' && b.page.document.title === `${el(b, 'circle-heading').textContent} – CaCi` && !el(b, 'circle-pulse').disabled;

describe('verbs and resolving a fact, through the pages, against the real service (R-025 VR-AC-12)', () => {
  const lineViews = (b) => el(b, 'circle-thread').children.flatMap((row) => row.querySelector('[data-slot="lines"]').children).map((l) => ({
    num: l.querySelector('[data-slot="number"]').hidden ? '' : l.querySelector('[data-slot="number"]').textContent,
    text: l.querySelector('[data-slot="text"]').textContent,
    buttons: l.querySelector('[data-slot="main"]') === null ? [] : [l.querySelector('[data-slot="main"]'), ...l.querySelector('[data-slot="verbs"]').children].filter((b) => !b.hidden),
    state: l.querySelector('[data-slot="state"]')?.textContent ?? '',
  }));
  const idleCircle = (b) => !el(b, 'circle-pulse').disabled && !el(b, 'view-circle').hidden;
  const pulse = async (b) => {
    const before = cthread(b).length;
    el(b, 'circle-pulse').fire('click');
    await waitFor(() => idleCircle(b) && cthread(b).length >= before + 2 && cthread(b).at(-1).cls.startsWith('msg cacci'), 'the pulse answer');
  };
  const open = async (b, circle) => {
    b.go(`#/circle/${circle}`);
    await waitFor(() => circleReady(b), 'the circle screen');
  };

  it('/payments lists what is asked, for someone who may only read too; /paid 1 deals with it for them alone, and Undo brings it back (R-031 D18, D19)', async () => {
    await boot();
    const [eve, gus] = [browser(), browser()];
    await register(eve, 'eve', 'Eve');
    await register(gus, 'gus', 'Gus');
    const circles = createCirclesClient({ fetchFn: eve.fetchFn });
    const club = (await circles.createCircle({ name: 'Yoga' })).value.id;
    expect((await circles.invite(club, { username: 'gus', role: 'observer' })).ok).toBe(true);
    const theirs = createCirclesClient({ fetchFn: gus.fetchFn });
    expect((await theirs.acceptInvitation((await theirs.myInvitations()).value.items[0].id)).ok).toBe(true);
    const notes = createNotesClient({ fetchFn: eve.fetchFn });
    for (const [text, scope] of [['Mats are £12 each, please pay Eve.', { kind: 'circle', circleId: club }], ['Omar has paid his subs.', { kind: 'circle', circleId: club }], ['Toilets need to be resolved.', { kind: 'circle', circleId: club }], ['Please pay the £40 water bill.', undefined]]) {
      const made = await notes.propose(text, scope);
      expect((await notes.approve(made.value.id)).ok, text).toBe(true);
    }
    const type = async (b, text, said) => {
      el(b, 'circle-update-text').value = text;
      el(b, 'circle-update-form').fire('submit');
      await waitFor(() => idleCircle(b) && said.test(cthread(b).at(-1)?.text ?? ''), `the answer to ${text}`);
    };
    await open(gus, club);
    await type(gus, '/payments', /to be paid/);
    expect(cthread(gus).at(-1)).toMatchObject({ text: '1 payment to be paid.', lines: ['Mats are £12 each, please pay Eve.'] });
    expect(el(gus, 'circle-update-text').value).toBe('');
    await type(gus, '/payments all', /in all/);
    // members of a new circle see only what is for everyone and their own entry, so nothing says that Omar has paid (R-030)
    expect(cthread(gus).at(-1)).toMatchObject({ text: '1 payment in all, paid ones too.', lines: ['Mats are £12 each, please pay Eve.'] });
    await open(eve, club);
    await type(eve, '/payments all', /in all/);
    expect(cthread(eve).at(-1).lines).toEqual(['Omar has paid his subs. · already paid', 'Mats are £12 each, please pay Eve.']);
    await type(gus, '/tasks', /open task/);
    expect(cthread(gus).at(-1).lines).toEqual(['Toilets need to be resolved.']);

    await type(gus, '/payments', /to be paid/);
    expect(lineViews(gus).at(-1).buttons.map((b) => b.textContent)).toEqual(["I've paid", 'Not for me']);
    await type(gus, '/paid 1', /^Mark this as paid: done/);
    await type(gus, '/payments', /to be paid/); // it is still asked for, and the list says he has dealt with it
    const row = () => el(gus, 'circle-thread').children.at(-1).querySelector('[data-slot="lines"]').children[0];
    expect(row().querySelector('[data-slot="facts"]').hidden).toBe(false);
    expect(lineViews(gus).at(-1).state).toBe('Hidden for you');
    row().querySelector('[data-slot="facts"]').children[0].querySelector('[data-slot="undo"]').fire('click');
    await waitFor(() => idleCircle(gus) && cthread(gus).at(-1)?.text === 'Undone: it will be in your checks again.', 'the undo');

    // Eve corrects it: it was only a price. The buttons follow, and it leaves everyone's list (R-031 D16, D17)
    await type(eve, '/payments', /to be paid/);
    const mats = () => el(eve, 'circle-thread').children.findLast((r) => r.querySelector('[data-slot="lines"]').children.length > 0).querySelector('[data-slot="lines"]').children[0].querySelector('[data-slot="facts"]').children[0];
    for (const [value, said, buttons] of [['note', 'a note', ['Not for me']], ['payment-open', 'a payment to be paid', ["I've paid"]]]) {
      mats().querySelector('[data-slot="type"]').value = value;
      mats().querySelector('[data-slot="setType"]').fire('click');
      await waitFor(() => idleCircle(eve) && cthread(eve).at(-1)?.text === `"Mats are £12 each, please pay Eve." is now ${said}, for everyone who can see it.`, `it to be ${said}`);
      expect([mats().querySelector('[data-slot="main"]').textContent]).toEqual(buttons);
      await type(gus, '/payments', value === 'note' ? /^Nothing to be paid/ : /^1 payment to be paid/);
    }

    // on Home the owner sees both what the circle asks and her own, each with where it is from
    eve.go('#/');
    await waitFor(() => idle(eve), 'Home');
    el(eve, 'question-text').value = '/payments';
    el(eve, 'question-form').fire('submit');
    const home = () => el(eve, 'chat-thread').children.at(-1);
    await waitFor(() => idle(eve) && home()?.querySelector('[data-slot="text"]').textContent === '2 payments to be paid.', 'the list on Home');
    expect(home().querySelector('[data-slot="lines"]').children.map((l) => l.querySelector('[data-slot="text"]').textContent).sort()).toEqual(['Mats are £12 each, please pay Eve. (From: "Yoga")', 'Please pay the £40 water bill. (From: your own notes)']);
  }, 30_000);

  it('a member pays this week from the Pulse, it leaves their view only, the owner removes it for everyone, next week appears fresh', async () => {
    await boot();
    const eve = browser();
    await register(eve, 'eve', 'Eve');
    const fay = browser();
    await register(fay, 'fay', 'Fay');
    const gus = browser();
    await register(gus, 'gus', 'Gus');
    const circles = createCirclesClient({ fetchFn: eve.fetchFn });
    const club = (await circles.createCircle({ name: 'Yoga' })).value.id;
    for (const [who, name, role] of [[fay, 'fay', 'member'], [gus, 'gus', 'observer']]) {
      expect((await circles.invite(club, { username: name, role })).ok).toBe(true);
      const theirs = createCirclesClient({ fetchFn: who.fetchFn });
      expect((await theirs.acceptInvitation((await theirs.myInvitations()).value.items[0].id)).ok).toBe(true);
    }
    const eveNotes = createNotesClient({ fetchFn: eve.fetchFn });
    const post = async (text) => {
      const made = await eveNotes.propose(text, { kind: 'circle', circleId: club });
      expect((await eveNotes.approve(made.value.id)).ok).toBe(true);
    };
    await post('Pay for this week yoga class by Friday YOGA-ONE');

    // fay: the Pulse numbers the point and offers Not for me, not Remove for everyone
    await open(fay, club);
    await pulse(fay);
    let views = lineViews(fay);
    expect(views).toHaveLength(1);
    expect(views[0].num).toBe('1.');
    expect(views[0].text).toContain('YOGA-ONE');
    expect(views[0].buttons.map((x) => x.textContent)).toEqual(['Not for me']);
    // ... and pays it by typing, as pay has no button (A1)
    el(fay, 'circle-update-text').value = '/paid 1';
    el(fay, 'circle-update-form').fire('submit');
    await waitFor(() => idleCircle(fay) && (cthread(fay).at(-1)?.text ?? '').startsWith('Mark this as paid: done for point 1'), 'the thread to say it was done');
    expect(lineViews(fay)[0].state).toBe('Hidden for you');
    // the next Pulse leaves it out for fay
    await pulse(fay);
    expect(cthread(fay).at(-1).text + cthread(fay).at(-1).lines.join()).not.toContain('YOGA-ONE');
    // Undo, on the first answer, brings it back to the next Pulse; then she hides it again by its button
    const firstFact = () => el(fay, 'circle-thread').children.flatMap((row) => row.querySelector('[data-slot="lines"]').children).find((l) => l.querySelector('[data-slot="facts"]')?.children.length > 0).querySelector('[data-slot="facts"]').children[0];
    firstFact().querySelector('[data-slot="undo"]').fire('click');
    await waitFor(() => idleCircle(fay) && cthread(fay).at(-1)?.text === 'Undone: it will be in your checks again.', 'the undo');
    await pulse(fay);
    expect(cthread(fay).at(-1).lines.join()).toContain('YOGA-ONE');
    firstFact().querySelector('[data-slot="main"]').fire('click');
    await waitFor(() => idleCircle(fay) && (cthread(fay).at(-1)?.text ?? '').startsWith('Clear this for me: done'), 'hiding it again');

    // gus (an observer) still sees it, and may deal with it for himself
    await open(gus, club);
    await pulse(gus);
    views = lineViews(gus);
    expect(views[0].text).toContain('YOGA-ONE');
    expect(views[0].buttons.map((x) => x.textContent)).toEqual(['Not for me']);

    // eve, the owner, is offered remove as well
    await open(eve, club);
    await pulse(eve);
    views = lineViews(eve);
    expect(views[0].buttons.map((x) => x.textContent)).toEqual(['Not for me', 'Remove for everyone']);

    // next week's request is a new fact and appears fresh for fay, while last week's stays cleared for her
    await post('Pay for next week yoga class by Friday YOGA-TWO');
    await pulse(fay);
    const fresh = cthread(fay).at(-1).lines.join('\n');
    expect(fresh).toContain('YOGA-TWO');
    expect(fresh).not.toContain('YOGA-ONE');

    // fay types /clear 1 in the update box: it is a command, not a note
    el(fay, 'circle-update-text').value = '/clear 1';
    el(fay, 'circle-update-form').fire('submit');
    await waitFor(() => idleCircle(fay) && (cthread(fay).at(-1)?.text ?? '').includes('done for point 1'), 'the typed command to be done');
    expect(cthread(fay).some((m) => m.text === 'Recorded against the circle "Yoga"')).toBe(false);

    // eve removes the first request for everyone: gus no longer sees it
    await pulse(eve);
    const viewsEve = lineViews(eve);
    const yogaOne = viewsEve.find((v) => v.text.includes('YOGA-ONE'));
    expect(yogaOne.buttons.map((x) => x.textContent)).toContain('Remove for everyone');
    yogaOne.buttons.find((x) => x.textContent === 'Remove for everyone').fire('click');
    const asked = el(eve, 'circle-thread').children.flatMap((row) => row.querySelector('[data-slot="lines"]').children).flatMap((l) => l.querySelector('[data-slot="facts"]').children).find((f) => !f.querySelector('[data-slot="ask"]').hidden);
    expect(asked.querySelector('[data-slot="question"]').textContent).toMatch(/^Remove ".*YOGA-ONE.*" for everyone\? This cannot be undone\.$/);
    asked.querySelector('[data-slot="yes"]').fire('click');
    await waitFor(() => idleCircle(eve) && (cthread(eve).at(-1)?.text ?? '').startsWith('Remove this fact for everyone: done'), 'the removal');
    await pulse(gus);
    expect(cthread(gus).at(-1).lines.join('\n')).not.toContain('YOGA-ONE');
    expect(cthread(gus).at(-1).lines.join('\n')).toContain('YOGA-TWO');
  });

  it('the HydraRide notes: a Pulse that reads as plain text, facts in words, hide and undo, and a removal that asks first (R-025 Amendment 1)', async () => {
    await boot();
    const mia = browser();
    await register(mia, 'mia', 'Mia');
    const raj = browser();
    await register(raj, 'raj', 'Raj');
    const circles = createCirclesClient({ fetchFn: mia.fetchFn });
    const ride = (await circles.createCircle({ name: 'HydraRide' })).value.id;
    expect((await circles.invite(ride, { username: 'raj', role: 'member' })).ok).toBe(true);
    const theirs = createCirclesClient({ fetchFn: raj.fetchFn });
    expect((await theirs.acceptInvitation((await theirs.myInvitations()).value.items[0].id)).ok).toBe(true);
    // the owner's real notes, retold: several small updates, not one long one
    await open(mia, ride);
    for (const note of ['HydraRide is a charity ride over three distances, all from the same place.', 'Speak to the parish about the road closure by Friday. Speak to the council about the licence by Friday.', 'Toilets need to be resolved by Friday. Food and drink at the finish is unresolved, decide by Friday.', 'Registration is unresolved, decide by Friday.']) {
      el(mia, 'circle-update-text').value = note;
      el(mia, 'circle-update-form').fire('submit');
      const button = el(mia, 'circle-preview-approve');
      await waitFor(() => idleCircle(mia) && el(mia, 'circle-update-text').value === '' && !button.disabled, 'the preview');
      button.fire('click');
      await waitFor(() => idleCircle(mia) && cthread(mia).at(-1)?.text.startsWith('Recorded against the circle "HydraRide"') && !el(mia, 'circle-update-text').disabled, 'the note to be filed');
    }

    const slotOf = (node, name) => node.querySelector(`[data-slot="${name}"]`);
    /** Every button on show, looking only inside what is on show. */
    const onShow = (node) => (node.hidden ? [] : [...(node.tagName === 'button' ? [node.textContent] : []), ...node.children.flatMap(onShow)]);
    const answerOf = (b) => el(b, 'circle-thread').children.filter((row) => slotOf(row, 'lines').children.some((l) => !slotOf(l, 'details').hidden)).at(-1);
    const pointOf = (b, words) => slotOf(answerOf(b), 'lines').children.find((l) => slotOf(l, 'text').textContent.includes(words));
    const factOf = (b, words) => slotOf(pointOf(b, words), 'facts').children[0];

    await pulse(mia);
    const points = slotOf(answerOf(mia), 'lines').children;
    expect(points.length).toBeGreaterThanOrEqual(3);
    expect(onShow(answerOf(mia))).toEqual(points.map(() => 'Details')); // one control a point, and no verb
    expect(slotOf(answerOf(mia), 'origin').textContent).toBe('From: "HydraRide"');
    slotOf(pointOf(mia, 'Toilets'), 'details').fire('click');
    expect(slotOf(factOf(mia, 'Toilets'), 'words').textContent).toContain('Toilets need to be resolved');
    expect(onShow(pointOf(mia, 'Toilets'))).toEqual(['Details', 'Done', 'More']); // a task: hiding it is under More (R-031 D17)

    // Mia hides the food for herself, and thinks again
    slotOf(factOf(mia, 'Food'), 'main').fire('click'); // filed as a note, so it is the main button
    await waitFor(() => idleCircle(mia) && slotOf(factOf(mia, 'Food'), 'state').textContent === 'Hidden for you', 'the food hidden');
    slotOf(factOf(mia, 'Food'), 'undo').fire('click');
    await waitFor(() => idleCircle(mia) && slotOf(factOf(mia, 'Food'), 'state').hidden, 'the food back');

    // the toilets are arranged: she removes that for everyone, which takes two presses, and cancelling changes nothing
    const remove = () => slotOf(factOf(mia, 'Toilets'), 'verbs').children.find((b) => b.textContent === 'Remove for everyone');
    remove().fire('click');
    slotOf(factOf(mia, 'Toilets'), 'no').fire('click');
    await open(raj, ride);
    await pulse(raj);
    expect(pointOf(raj, 'Toilets')).toBeDefined();
    expect(slotOf(factOf(raj, 'Toilets'), 'verbs').children.map((b) => b.textContent)).toEqual(['Not for me']); // a member is not offered it
    expect(slotOf(factOf(raj, 'Toilets'), 'retype').hidden).toBe(true);
    remove().fire('click');
    slotOf(factOf(mia, 'Toilets'), 'yes').fire('click');
    await waitFor(() => idleCircle(mia) && slotOf(factOf(mia, 'Toilets'), 'state').textContent === 'Deleted', 'the removal');
    for (const b of [mia, raj]) {
      await pulse(b);
      expect(pointOf(b, 'Toilets')).toBeUndefined();
      expect(pointOf(b, 'Food')).toBeDefined();
    }
  });

  it('a manager presses Done on toilets: it leaves everyone\'s Pulse and /tasks, the change log says who, and Undo brings it back for everyone (R-031 TY-AC-04)', async () => {
    await boot();
    const [ann, max, bob] = [browser(), browser(), browser()];
    await register(ann, 'ann', 'Ann');
    await register(max, 'max', 'Max');
    await register(bob, 'bob', 'Bob');
    const circles = createCirclesClient({ fetchFn: ann.fetchFn });
    const ride = (await circles.createCircle({ name: 'Ride', visibility: 'shared' })).value.id;
    for (const [b, username, role] of [[max, 'max', 'manager'], [bob, 'bob', 'member']]) {
      expect((await circles.invite(ride, { username, role })).ok).toBe(true);
      const theirs = createCirclesClient({ fetchFn: b.fetchFn });
      expect((await theirs.acceptInvitation((await theirs.myInvitations()).value.items[0].id)).ok).toBe(true);
    }
    const notes = createNotesClient({ fetchFn: ann.fetchFn });
    for (const text of ['Toilets need to be resolved by Friday.', 'Medals need to be ordered by Friday.', 'What are our sunk costs?']) {
      const made = await notes.propose(text, { kind: 'circle', circleId: ride });
      expect((await notes.approve(made.value.id)).ok, text).toBe(true);
    }
    const type = async (b, text, said) => {
      el(b, 'circle-update-text').value = text;
      el(b, 'circle-update-form').fire('submit');
      await waitFor(() => idleCircle(b) && said.test(cthread(b).at(-1)?.text ?? ''), `the answer to ${text}`);
    };
    const answerRow = (b, n) => el(b, 'circle-thread').children.findLast((r) => r.querySelector('[data-slot="lines"]').children.length > 0).querySelector('[data-slot="lines"]').children[n].querySelector('[data-slot="facts"]').children[0];
    const buttons = (b, n) => [answerRow(b, n).querySelector('[data-slot="main"]'), ...answerRow(b, n).querySelector('[data-slot="verbs"]').children].filter((x) => !x.hidden).map((x) => x.textContent);
    const state = (b, n) => answerRow(b, n).querySelector('[data-slot="state"]').textContent;
    const undo = (b, n) => answerRow(b, n).querySelector('[data-slot="undo"]');
    for (const b of [ann, max, bob]) await open(b, ride);

    // a member sees no such button, and typing it is refused in words
    await type(bob, '/tasks', /^2 open tasks/);
    expect(cthread(bob).at(-1).lines).toEqual(['Medals need to be ordered by Friday.', 'Toilets need to be resolved by Friday.']);
    expect(buttons(bob, 1)).toEqual(['Not for me']);
    await type(bob, '/done 2', /^Only an owner or a manager can mark a fact as done/);

    await type(max, '/tasks', /^2 open tasks/);
    expect(buttons(max, 1)).toEqual(['Done', 'Not for me']);
    answerRow(max, 1).querySelector('[data-slot="main"]').fire('click');
    await waitFor(() => idleCircle(max) && cthread(max).at(-1)?.text === 'Point 2 is done, for everyone. It is out of everyone\'s checks.', 'it done');
    expect([state(max, 1), undo(max, 1).hidden, buttons(max, 1)]).toEqual(['Done, for everyone', false, []]);

    await type(bob, '/tasks', /^1 open task\./);
    await pulse(bob);
    expect(cthread(bob).at(-1).lines.join(' ')).toContain('Medals');
    expect(cthread(bob).at(-1).lines.join(' ')).not.toContain('Toilets');
    await type(bob, '/tasks all', /^2 tasks in all/);
    expect(cthread(bob).at(-1).lines).toEqual(['Medals need to be ordered by Friday.', 'Toilets need to be resolved by Friday. · closed']);
    expect([state(bob, 1), undo(bob, 1).hidden]).toEqual(['Done, for everyone', true]); // only who may close it may open it again
    const log = await createLedgerClient({ fetchFn: ann.fetchFn }).list({ kind: 'circle', circleId: ride });
    expect(log.value.items[0]).toMatchObject({ action: 'closed', summary: 'Toilets need to be resolved by Friday.', by: { username: 'max' } });

    // from a list of everything too, by anyone who may, and for everyone
    await type(ann, '/tasks all', /^2 tasks in all/);
    undo(ann, 1).fire('click');
    await waitFor(() => idleCircle(ann) && cthread(ann).at(-1)?.text === 'Undone: it is open again, for everyone.', 'the undo');
    expect(buttons(ann, 1)).toEqual(['Done', 'Not for me', 'Remove for everyone']);
    await type(bob, '/tasks', /^2 open tasks/);

    // typed, on a list; a question is answered; twice says so
    await type(max, '/questions', /^1 open question/);
    expect(buttons(max, 0)).toEqual(['Answered', 'Not for me']);
    await type(max, '/done 1', /^Point 1 is answered, for everyone/);
    await type(max, '/done 1', /^Point 1 was already answered, for everyone/);
    await type(bob, '/questions', /^No open questions/);
  }, 30_000);

  it('an outsider who holds a reference gets the made-up-circle answer, and a mistyped verb files nothing', async () => {
    await boot();
    const eve = browser();
    await register(eve, 'eve', 'Eve');
    const dan = browser();
    await register(dan, 'dan', 'Dan');
    const club = (await createCirclesClient({ fetchFn: eve.fetchFn }).createCircle({ name: 'Yoga' })).value.id;
    const eveNotes = createNotesClient({ fetchFn: eve.fetchFn });
    const made = await eveNotes.propose('Pay for this week yoga class by Friday YOGA-ONE', { kind: 'circle', circleId: club });
    expect((await eveNotes.approve(made.value.id)).ok).toBe(true);
    const factId = made.value.summary.newItems[0];
    const { createFactsClient } = await import('./facts-client.js');
    const stray = await createFactsClient({ fetchFn: dan.fetchFn }).resolve({ scope: { kind: 'circle', circleId: club }, id: factId }, 'paid');
    const madeUp = await createFactsClient({ fetchFn: dan.fetchFn }).resolve({ scope: { kind: 'circle', circleId: 'c0000000000000000' }, id: factId }, 'paid');
    expect(stray).toEqual(madeUp);
    expect(stray.error).toMatchObject({ kind: 'not-found', what: 'circle' });

    await open(eve, club);
    el(eve, 'circle-update-text').value = '/dance 1';
    el(eve, 'circle-update-form').fire('submit');
    await waitFor(() => idleCircle(eve) && (cthread(eve).at(-1)?.text ?? '').startsWith('There is no verb "dance"'), 'the answer to a mistyped verb');
    expect(cthread(eve).map((m) => m.text)).toEqual(['/dance 1', 'There is no verb "dance". The verbs are: /clear, /paid, /done, /remove. Type /help for the lists too.']);
  });
});
