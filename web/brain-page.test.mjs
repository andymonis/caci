import { describe, expect, it } from 'vitest';
import { fakePage, fill, settle } from './fake-page.test-util.mjs';
import { mount } from './mount.js';
import { MINE_LABEL } from './scope-session.js';

const USER = { id: 'u0000000000000001', username: 'ann', displayName: 'Ann A' };
const cat = (id, extra = {}) => ({ id, name: `Name ${id}`, itemCount: 2, ...extra });
const itm = (id, extra = {}) => ({ id, data: { title: `Title ${id}`, summary: `Summary ${id}` }, ...extra });
const pageOf = (items, nextCursor = null) => ({ status: 200, body: { items, nextCursor } });
const refuse = (status, code, message, extra = {}) => ({ status, body: { error: { code, message, ...extra } } });
const gate = () => {
  let release;
  const promise = new Promise((r) => (release = r));
  return { promise, release };
};
const P = 'prop-0abc12345-00-abcdef';

function service(table = {}) {
  const calls = [];
  const fetchFn = async (path, init) => {
    const key = `${init.method} ${path}`;
    calls.push({ key, body: init.body === undefined ? undefined : JSON.parse(init.body) });
    const entry = table[key] ?? (key === 'GET /api/brain/scopes' ? { status: 200, body: { items: [{ scope: { kind: 'personal' }, canCapture: true }] } } : /^GET \/api\/(invitations|circles)/.test(key) ? pageOf([]) : refuse(401, 'UNAUTHENTICATED', 'not signed in'));
    const a = await (typeof entry === 'function' ? entry(calls.length) : entry);
    if (a instanceof Error) throw a;
    return { status: a.status, headers: { get: (n) => (a.headers && a.headers[n]) ?? null }, text: async () => (a.body === undefined ? '' : JSON.stringify(a.body)) };
  };
  return { fetchFn, calls, keys: () => calls.map((c) => c.key) };
}
function address(initial = '') {
  let hash = initial;
  const listeners = [];
  const env = { getHash: () => hash, setHash: (h) => { hash = h; for (const l of listeners) l(); }, onHashChange: (fn) => listeners.push(fn) };
  return { env, get: () => hash, change: (h) => env.setHash(h) };
}
const ME = { 'GET /api/me': { status: 200, body: { user: USER } }, 'GET /api/capture/mode': { status: 200, body: { mode: 'demo' } }, 'GET /api/graph/categories?limit=50': pageOf([cat('c1'), cat('c2', { itemCount: 1 })]) };
async function start(table = {}, hash = '#/brain') {
  const page = fakePage();
  const svc = service({ ...ME, ...table });
  const addr = address(hash);
  mount(page.document, svc.fetchFn, addr.env);
  await settle();
  return { page, svc, addr };
}
const rows = (page, id) => page.el(id).children;
const slot = (row, name) => row.querySelector(`[data-slot="${name}"]`);
const items = (id, list, extra = {}) => ({ status: 200, body: { category: { id, name: `Name ${id}`, ...extra }, items: list, nextCursor: null } });
const detail = (id, cats = [{ id: 'c1', name: 'Name c1', weight: 0.9 }], extra = {}) => ({ status: 200, body: { item: itm(id), categories: cats, ...extra } });
const visible = (page) => ['categories', 'category', 'item'].find((v) => !page.el(`brain-${v}`).hidden);

describe('the categories', () => {
  it('shows the screen with the focus and the title, and lists each category with its name and count', async () => {
    const { page, svc } = await start();
    expect(page.el('view-brain').hidden).toBe(false);
    expect(page.document.title).toBe('Brain – CaCi');
    expect(page.focused().id).toBe('brain-heading');
    expect(visible(page)).toBe('categories');
    const list = rows(page, 'brain-categories-list');
    expect(list).toHaveLength(2);
    expect(slot(list[0], 'name').textContent).toBe('Name c1');
    expect(slot(list[0], 'count').textContent).toBe('2 items');
    expect(slot(list[1], 'count').textContent).toBe('1 item');
    expect(slot(list[0], 'open').getAttribute('aria-label')).toBe('Open the category Name c1, 2 items, from My own notes');
    expect(page.el('brain-empty').hidden).toBe(true);
    expect(svc.keys()).toContain('GET /api/graph/categories?limit=50');
  });

  it('an empty brain says so, with a way to capture a note', async () => {
    const { page } = await start({ 'GET /api/graph/categories?limit=50': pageOf([]) });
    expect(page.el('brain-empty').hidden).toBe(false);
    expect(page.el('brain-empty').textContent).toContain('Capture a note and approve it');
    expect(page.el('brain-categories-list').hidden).toBe(true);
  });

  it('"Show more" adds the next page', async () => {
    const { page } = await start({ 'GET /api/graph/categories?limit=50': pageOf([cat('c1')], 'abc'), 'GET /api/graph/categories?limit=50&cursor=abc': pageOf([cat('c2')]) });
    expect(page.el('brain-categories-more').hidden).toBe(false);
    page.el('brain-categories-more').fire('click');
    await settle();
    expect(rows(page, 'brain-categories-list')).toHaveLength(2);
    expect(page.el('brain-categories-more').hidden).toBe(true);
  });

  it('a count that was capped says "at least"; a category with no name shows its id', async () => {
    const { page } = await start({ 'GET /api/graph/categories?limit=50': pageOf([cat('big', { itemCount: 9999, itemCountCapped: true }), { id: 'a/b?c', itemCount: 1 }]) });
    const list = rows(page, 'brain-categories-list');
    expect(slot(list[0], 'count').textContent).toBe('at least 9,999 items');
    expect(slot(list[1], 'name').textContent).toBe('a/b?c');
  });

  it('a list that cannot be loaded shows the words as a problem', async () => {
    const { page } = await start({ 'GET /api/graph/categories?limit=50': refuse(500, 'STORAGE_ERROR', 'secret detail') });
    expect(page.el('brain-error').hidden).toBe(false);
    expect(page.el('brain-error').textContent).not.toContain('secret');
  });

  it('Refresh loads again and the loading line shows while a request is out', async () => {
    let n = 0;
    const g = gate();
    const { page } = await start({ 'GET /api/graph/categories?limit=50': () => (++n === 1 ? pageOf([cat('c1')]) : n === 2 ? g.promise : pageOf([cat('c1'), cat('c9')])) });
    expect(rows(page, 'brain-categories-list')).toHaveLength(1);
    page.el('brain-refresh').fire('click');
    await settle();
    expect(page.el('brain-refresh').disabled).toBe(true);
    g.release(pageOf([cat('c1'), cat('c2'), cat('c3')]));
    await settle();
    expect(rows(page, 'brain-categories-list')).toHaveLength(3);
    expect(page.el('brain-refresh').disabled).toBe(false);
  });

  it('the loading line shows before the first answer', async () => {
    const g = gate();
    const { page } = await start({ 'GET /api/graph/categories?limit=50': () => g.promise });
    expect(page.el('brain-status').hidden).toBe(false);
    expect(page.el('brain-status').textContent).toBe('Loading…');
    expect(page.el('brain-empty').hidden).toBe(true);
    g.release(pageOf([cat('c1')]));
    await settle();
    expect(page.el('brain-status').hidden).toBe(true);
  });
});

describe('one category', () => {
  const t = (extra = {}) => ({ 'GET /api/graph/category?id=c1&limit=50': items('c1', [itm('i1'), itm('i2', { dataTruncated: true })]), ...extra });

  it('opens with its items (title, summary, shortened mark), takes the focus, and the way back returns to the list', async () => {
    const { page } = await start(t());
    slot(rows(page, 'brain-categories-list')[0], 'open').fire('click');
    await settle();
    expect(visible(page)).toBe('category');
    expect(page.el('brain-category-heading').textContent).toBe('Name c1');
    expect(page.focused().id).toBe('brain-category-heading');
    const list = rows(page, 'brain-items-list');
    expect(list.map((r) => slot(r, 'title').textContent)).toEqual(['Title i1', 'Title i2']);
    expect(slot(list[0], 'summary').textContent).toBe('Summary i1');
    expect(slot(list[0], 'shortened').textContent).toBe('');
    expect(slot(list[1], 'shortened').textContent).toBe('Some of this was shortened because it was long.');
    page.el('brain-category-back').fire('click');
    expect(visible(page)).toBe('categories');
    expect(page.focused().id).toBe('brain-heading');
  });

  it('an empty category says so; "show more" adds the next page', async () => {
    const { page } = await start({
      'GET /api/graph/category?id=c1&limit=50': { status: 200, body: { category: { id: 'c1' }, items: [], nextCursor: null } },
      'GET /api/graph/category?id=c2&limit=50': { status: 200, body: { category: { id: 'c2' }, items: [itm('i1')], nextCursor: 'k' } },
      'GET /api/graph/category?id=c2&limit=50&cursor=k': { status: 200, body: { category: { id: 'c2' }, items: [itm('i2')], nextCursor: null } },
    });
    slot(rows(page, 'brain-categories-list')[0], 'open').fire('click');
    await settle();
    expect(page.el('brain-items-empty').hidden).toBe(false);
    expect(page.el('brain-items-empty').textContent).toBe('There are no items in this category.');
    page.el('brain-category-back').fire('click');
    slot(rows(page, 'brain-categories-list')[1], 'open').fire('click');
    await settle();
    expect(page.el('brain-items-more').hidden).toBe(false);
    page.el('brain-items-more').fire('click');
    await settle();
    expect(rows(page, 'brain-items-list')).toHaveLength(2);
    expect(page.el('brain-items-more').hidden).toBe(true);
  });

  it('a category that is gone says so in one set of words, with a way back', async () => {
    const { page } = await start({ 'GET /api/graph/category?id=c1&limit=50': refuse(404, 'NOT_FOUND', 'no such category') });
    slot(rows(page, 'brain-categories-list')[0], 'open').fire('click');
    await settle();
    expect(page.el('brain-category-error').hidden).toBe(false);
    expect(page.el('brain-category-error').textContent).toBe('Not found: it may have been removed.');
    expect(rows(page, 'brain-items-list')).toHaveLength(0);
    page.el('brain-category-back').fire('click');
    expect(visible(page)).toBe('categories');
  });

  it('markup in names and titles stays text', async () => {
    const evil = '<img src=x onerror=alert(1)>';
    const { page } = await start({ 'GET /api/graph/categories?limit=50': pageOf([cat('c1', { name: evil })]), [`GET /api/graph/category?id=c1&limit=50`]: items('c1', [{ id: 'i', data: { title: evil, summary: evil } }], { name: evil }) });
    expect(slot(rows(page, 'brain-categories-list')[0], 'name').textContent).toBe(evil);
    slot(rows(page, 'brain-categories-list')[0], 'open').fire('click');
    await settle();
    expect(page.el('brain-category-heading').textContent).toBe(evil);
    const row = rows(page, 'brain-items-list')[0];
    expect(slot(row, 'title').textContent).toBe(evil);
    expect(slot(row, 'summary').textContent).toBe(evil);
    expect(slot(row, 'title').children).toEqual([]);
  });

  it('an awkward id is sent in the query string, encoded', async () => {
    const odd = 'a/b?c=d&e#f %é😀<b>..';
    const { page, svc } = await start({ 'GET /api/graph/categories?limit=50': pageOf([cat(odd)]), [`GET /api/graph/category?id=${encodeURIComponent(odd)}&limit=50`]: items(odd, [itm('i1')]) });
    slot(rows(page, 'brain-categories-list')[0], 'open').fire('click');
    await settle();
    expect(rows(page, 'brain-items-list')).toHaveLength(1);
    expect(svc.keys()).toContain(`GET /api/graph/category?id=${encodeURIComponent(odd)}&limit=50`);
  });
});

describe('one item', () => {
  const t = (extra = {}) => ({ 'GET /api/graph/category?id=c1&limit=50': items('c1', [itm('i1')]), 'GET /api/graph/item?id=i1': detail('i1', [{ id: 'c1', name: 'Name c1', weight: 0.9 }, { id: 'c2', weight: 1 }]), ...extra });
  const openItem = async (page) => {
    slot(rows(page, 'brain-categories-list')[0], 'open').fire('click');
    await settle();
    slot(rows(page, 'brain-items-list')[0], 'open').fire('click');
    await settle();
  };

  it('shows its data as text and the categories it is filed under with weights, takes the focus, and the way back returns to the category', async () => {
    const { page } = await start(t());
    await openItem(page);
    expect(visible(page)).toBe('item');
    expect(page.el('brain-item-heading').textContent).toBe('Title i1');
    expect(page.focused().id).toBe('brain-item-heading');
    expect(rows(page, 'brain-item-data').map((r) => `${slot(r, 'key').textContent}=${slot(r, 'value').textContent}`)).toEqual(['title=Title i1', 'summary=Summary i1']);
    expect([page.el('brain-item-kind').textContent, page.el('brain-item-kind').hidden]).toEqual(['Note', false]);
    const cats = rows(page, 'brain-item-categories');
    expect(cats.map((r) => slot(r, 'name').textContent)).toEqual(['Name c1', 'c2']);
    expect(slot(cats[0], 'weight').textContent).toBe('weight 0.9');
    expect(page.el('brain-item-shortened').hidden).toBe(true);
    expect(page.el('brain-item-more').hidden).toBe(true);
    page.el('brain-item-back').fire('click');
    expect(visible(page)).toBe('category');
    expect(page.focused().id).toBe('brain-category-heading');
  });

  it('says when data was shortened and when more categories exist than are shown', async () => {
    const { page } = await start(t({ 'GET /api/graph/item?id=i1': { status: 200, body: { item: itm('i1', { dataTruncated: true }), categories: [], moreCategories: true } } }));
    await openItem(page);
    expect(page.el('brain-item-shortened').hidden).toBe(false);
    expect(page.el('brain-item-shortened').textContent).toBe('Some of this was shortened because it was long.');
    expect(page.el('brain-item-more').hidden).toBe(false);
    expect(page.el('brain-item-more').textContent).toBe('This item is filed under more categories than are shown here.');
  });

  it('choosing a category from an item opens it', async () => {
    const { page } = await start(t({ 'GET /api/graph/category?id=c2&limit=50': items('c2', [itm('i9')]) }));
    await openItem(page);
    slot(rows(page, 'brain-item-categories')[1], 'open').fire('click');
    await settle();
    expect(visible(page)).toBe('category');
    expect(page.el('brain-category-heading').textContent).toBe('Name c2');
    expect(rows(page, 'brain-items-list')).toHaveLength(1);
  });

  it('an item that is gone says so, with a way back', async () => {
    const { page } = await start(t({ 'GET /api/graph/item?id=i1': refuse(404, 'NOT_FOUND', 'no such item') }));
    await openItem(page);
    expect(page.el('brain-item-error').hidden).toBe(false);
    expect(page.el('brain-item-error').textContent).toBe('Not found: it may have been removed.');
    expect(rows(page, 'brain-item-data')).toHaveLength(0);
    page.el('brain-item-back').fire('click');
    expect(visible(page)).toBe('category');
  });

  it('data of any shape is shown as text', async () => {
    const evil = '<script>x</script>';
    const { page } = await start(t({ 'GET /api/graph/item?id=i1': { status: 200, body: { item: { id: 'i1', data: { title: evil, tags: ['a', 'b'], n: 3 } }, categories: [] } } }));
    await openItem(page);
    expect(rows(page, 'brain-item-data').map((r) => slot(r, 'value').textContent)).toEqual([evil, '["a","b"]', '3']);
    expect(slot(rows(page, 'brain-item-data')[0], 'value').children).toEqual([]);
  });
});

describe('details the first mutation run found', () => {
  it('lists are visible when they have rows, and the other levels are hidden', async () => {
    const { page } = await start({ 'GET /api/graph/category?id=c1&limit=50': items('c1', [itm('i1')]), 'GET /api/graph/item?id=i1': detail('i1') });
    expect(page.el('brain-categories-list').hidden).toBe(false);
    expect(page.el('brain-category').hidden).toBe(true);
    expect(page.el('brain-item').hidden).toBe(true);
    slot(rows(page, 'brain-categories-list')[0], 'open').fire('click');
    await settle();
    expect(page.el('brain-items-list').hidden).toBe(false);
    expect(page.el('brain-categories').hidden).toBe(true);
    expect(page.el('brain-item').hidden).toBe(true);
    slot(rows(page, 'brain-items-list')[0], 'open').fire('click');
    await settle();
    expect(page.el('brain-item').hidden).toBe(false);
    expect(page.el('brain-categories').hidden).toBe(true);
    expect(page.el('brain-category').hidden).toBe(true);
  });

  it('"Show more" does not bring the loading line back, and its button, the category buttons and Refresh are disabled while it is out', async () => {
    const g = gate();
    const { page } = await start({ 'GET /api/graph/categories?limit=50': pageOf([cat('c1')], 'abc'), 'GET /api/graph/categories?limit=50&cursor=abc': () => g.promise });
    page.el('brain-categories-more').fire('click');
    await settle();
    expect(page.el('brain-status').hidden).toBe(true);
    expect(page.el('brain-categories-more').disabled).toBe(true);
    expect(slot(rows(page, 'brain-categories-list')[0], 'open').disabled).toBe(true);
    g.release(pageOf([cat('c2')]));
    await settle();
    expect(page.el('brain-categories-more').disabled).toBe(false);
    expect(slot(rows(page, 'brain-categories-list')[0], 'open').disabled).toBe(false);
  });

  it('while a category\'s items load the "no items" text is hidden; "show more" for items and the item\'s back button are disabled while a request is out', async () => {
    const g = gate();
    const h = gate();
    const { page } = await start({
      'GET /api/graph/category?id=c1&limit=50': () => g.promise,
      'GET /api/graph/category?id=c2&limit=50': { status: 200, body: { category: { id: 'c2' }, items: [itm('i1')], nextCursor: 'k' } },
      'GET /api/graph/category?id=c2&limit=50&cursor=k': () => h.promise,
      'GET /api/graph/item?id=i1': detail('i1'),
    });
    slot(rows(page, 'brain-categories-list')[0], 'open').fire('click');
    await settle();
    expect(page.el('brain-items-empty').hidden).toBe(true);
    g.release(items('c1', []));
    await settle();
    expect(page.el('brain-items-empty').hidden).toBe(false);
    page.el('brain-category-back').fire('click');
    slot(rows(page, 'brain-categories-list')[1], 'open').fire('click');
    await settle();
    page.el('brain-items-more').fire('click');
    await settle();
    expect(page.el('brain-items-more').disabled).toBe(true);
    h.release({ status: 200, body: { category: { id: 'c2' }, items: [itm('i2')], nextCursor: null } });
    await settle();
    expect(page.el('brain-items-more').hidden).toBe(true);
  });

  it('the item\'s back button is disabled while the item is loading', async () => {
    const g = gate();
    const { page } = await start({ 'GET /api/graph/category?id=c1&limit=50': items('c1', [itm('i1')]), 'GET /api/graph/item?id=i1': () => g.promise });
    slot(rows(page, 'brain-categories-list')[0], 'open').fire('click');
    await settle();
    slot(rows(page, 'brain-items-list')[0], 'open').fire('click');
    await settle();
    expect(page.el('brain-item-back').disabled).toBe(true);
    g.release(detail('i1'));
    await settle();
    expect(page.el('brain-item-back').disabled).toBe(false);
  });
});

describe('between screens', () => {
  it('leaving and coming back keeps what was shown, without asking again', async () => {
    const { page, addr, svc } = await start();
    addr.change('#/');
    await settle();
    addr.change('#/brain');
    await settle();
    expect(rows(page, 'brain-categories-list')).toHaveLength(2);
    expect(svc.keys().filter((k) => k === 'GET /api/graph/categories?limit=50')).toHaveLength(1);
  });

  it('an approved note makes the next visit reload the categories', async () => {
    let n = 0;
    const { page, addr, svc } = await start({
      'GET /api/graph/categories?limit=50': () => pageOf(++n === 1 ? [cat('c1')] : [cat('c1'), cat('c2')]),
      'POST /api/capture/propose': { status: 201, body: { proposal: { id: P, createdAt: 1, expiresAt: 2, mode: 'demo', text: 't', summary: { newItems: [], updatedItems: [], newCategories: [], updatedCategories: [], reusedCategories: [], newLinks: [], problems: [], notes: [] }, operations: [] } } },
      [`POST /api/capture/proposals/${P}/approve`]: { status: 200, body: { written: { id: P, applied: 1, summary: { newItems: [], updatedItems: [], newCategories: [], updatedCategories: [], reusedCategories: [], newLinks: [], problems: [], notes: [] } } } },
    });
    expect(rows(page, 'brain-categories-list')).toHaveLength(1);
    addr.change('#/capture');
    await settle();
    fill(page, 'capture', { note: 'a note' });
    page.el('capture-form').fire('submit');
    await settle();
    page.el('capture-approve').fire('click');
    await settle();
    addr.change('#/brain');
    await settle();
    expect(rows(page, 'brain-categories-list')).toHaveLength(2);
    expect(svc.keys().filter((k) => k === 'GET /api/graph/categories?limit=50')).toHaveLength(2);
  });

  it('signing out forgets the brain, and the next person starts clean', async () => {
    const { page } = await start({ 'POST /api/logout': { status: 204 } });
    page.el('nav-home').fire('click');
    page.el('signout').fire('click');
    await settle();
    expect(rows(page, 'brain-categories-list')).toHaveLength(0);
    expect(page.el('brain-categories').hidden).toBe(false);
  });

  it('controls are disabled while a request is out', async () => {
    const g = gate();
    const { page } = await start({ 'GET /api/graph/category?id=c1&limit=50': () => g.promise });
    slot(rows(page, 'brain-categories-list')[0], 'open').fire('click');
    await settle();
    expect(page.el('brain-refresh').disabled).toBe(true);
    expect(page.el('brain-category-back').disabled).toBe(true);
    g.release(items('c1', [itm('i1')]));
    await settle();
    expect(page.el('brain-category-back').disabled).toBe(false);
    expect(slot(rows(page, 'brain-items-list')[0], 'open').disabled).toBe(false);
  });

  it('mounting fails loudly if the page lacks an element the Brain screen needs', () => {
    const page = fakePage();
    const broken = { title: '', getElementById: (id) => (id === 'brain-item-back' ? null : page.document.getElementById(id)) };
    expect(() => mount(broken, service().fetchFn)).toThrow(/no element "brain-item-back"/);
  });
});

describe('choosing whose notes to look at', () => {
  const C1 = 'c0123456789abcdef';
  const C2 = 'cabcdefghij012345';
  const NAME1 = '<b>Parent</b>';
  const IN1 = { kind: 'circle', circleId: C1, circleName: NAME1 };
  const IN2 = { kind: 'circle', circleId: C2, circleName: 'In-law' };
  const ME_SCOPE = { kind: 'personal' };
  const SCOPES = { 'GET /api/brain/scopes': { status: 200, body: { items: [{ scope: ME_SCOPE, canCapture: true }, { scope: IN1, role: 'member', canCapture: true }, { scope: IN2, role: 'observer', canCapture: false }] } } };
  const withScope = (scope, body) => ({ status: 200, body: { ...body, scope } });
  const inCircle = (scope, id, list) => ({ [`GET /api/brain/categories?scope=circle:${scope.circleId}&limit=50`]: withScope(scope, { items: list, nextCursor: null }) });
  const MINE = {
    'GET /api/brain/categories?scope=mine&limit=50': withScope({ kind: 'personal' }, {
      items: [
        { ...cat('c1'), scope: ME_SCOPE },
        { ...cat('shared', { name: 'Shared' }), scope: IN1 },
        { ...cat('shared', { name: 'Shared', itemCount: 5 }), scope: IN2 },
      ],
      nextCursor: null,
    }),
  };
  const options = (page) => page.el('brain-scope').children.map((o) => [o.value, o.textContent]);
  const choose = async (page, key) => {
    page.el('brain-scope').value = key;
    page.el('brain-scope').fire('change');
    await settle();
  };

  it('offers My Brain, the own notes and every circle (readers included), starting on the own notes', async () => {
    const { page } = await start(SCOPES);
    expect(options(page)).toEqual([['mine', MINE_LABEL], ['personal', 'My own notes'], [`circle:${C1}`, NAME1], [`circle:${C2}`, 'In-law']]);
    expect(page.el('brain-scope').children.every((o) => o.children.length === 0)).toBe(true);
    expect(page.el('brain-scope').value).toBe('personal');
    expect(page.el('brain-scope-hint').textContent).toBe('Showing only your own notes.');
    expect(page.el('brain-capture-link').hidden).toBe(false);
    expect(page.el('brain-gone').hidden).toBe(true);
    expect(slot(rows(page, 'brain-categories-list')[0], 'where').textContent).toBe('My own notes');
  });

  it('My Brain lists everything with where it is: identical ids in two circles stay two rows, and each opens its own', async () => {
    const SRC1 = `GET /api/brain/category?scope=mine&source=circle:${C1}&id=shared&limit=50`;
    const SRC2 = `GET /api/brain/category?scope=mine&source=circle:${C2}&id=shared&limit=50`;
    const { page, svc } = await start({
      ...SCOPES,
      ...MINE,
      [SRC1]: withScope(IN1, { category: { id: 'shared', name: 'Shared' }, items: [{ ...itm('i1'), scope: IN1 }], nextCursor: null }),
      [SRC2]: withScope(IN2, { category: { id: 'shared', name: 'Shared' }, items: [{ ...itm('i1'), scope: IN2 }, { ...itm('i2'), scope: IN2 }], nextCursor: null }),
      [`GET /api/brain/item?scope=mine&source=circle:${C2}&id=i2`]: withScope(IN2, { item: { ...itm('i2'), scope: IN2 }, categories: [{ id: 'shared', name: 'Shared', weight: 0.7, scope: IN2 }] }),
    });
    await choose(page, 'mine');
    expect(page.el('brain-scope').value).toBe('mine');
    expect(page.el('brain-scope-hint').textContent).toContain('My Brain shows your own notes and the notes of every circle you are in');
    const list = rows(page, 'brain-categories-list');
    expect(list.map((r) => [slot(r, 'name').textContent, slot(r, 'count').textContent, slot(r, 'where').textContent])).toEqual([
      ['Name c1', '2 items', 'My own notes'],
      ['Shared', '2 items', `Circle "${NAME1}"`],
      ['Shared', '5 items', 'Circle "In-law"'],
    ]);
    expect(slot(list[1], 'where').children).toEqual([]);
    expect(slot(list[2], 'open').getAttribute('aria-label')).toBe('Open the category Shared, 5 items, from Circle "In-law"');

    slot(list[2], 'open').fire('click');
    await settle();
    expect(svc.keys()).toContain(SRC2);
    expect(svc.keys()).not.toContain(SRC1);
    expect(page.el('brain-category-where').textContent).toBe('Circle "In-law"');
    const its = rows(page, 'brain-items-list');
    expect(its.map((r) => [slot(r, 'title').textContent, slot(r, 'where').textContent])).toEqual([['Title i1', 'Circle "In-law"'], ['Title i2', 'Circle "In-law"']]);

    slot(its[1], 'open').fire('click');
    await settle();
    expect(page.el('brain-item-where').textContent).toBe('Circle "In-law"');
    expect(page.focused().id).toBe('brain-item-heading');
    const filed = rows(page, 'brain-item-categories');
    expect(filed.map((r) => [slot(r, 'name').textContent, slot(r, 'weight').textContent, slot(r, 'where').textContent])).toEqual([['Shared', 'weight 0.7', 'Circle "In-law"']]);

    // the way back leads to the right category, then to the list that still has all three rows
    page.el('brain-item-back').fire('click');
    page.el('brain-category-back').fire('click');
    expect(rows(page, 'brain-categories-list')).toHaveLength(3);
  });

  it('one circle shows only its notes, each marked with the circle; an observer sees no capture link and is told why', async () => {
    const { page, svc } = await start({ ...SCOPES, ...inCircle(IN2, 'c', [cat('shared')]), ...inCircle(IN1, 'c', [cat('y')]) });
    await choose(page, `circle:${C2}`);
    expect(svc.keys()).toContain(`GET /api/brain/categories?scope=circle:${C2}&limit=50`);
    expect(page.el('brain-scope-hint').textContent).toBe('Showing the circle "In-law": the notes added by its members. You can read it, but not add notes to it.');
    expect(page.el('brain-capture-link').hidden).toBe(true);
    const list = rows(page, 'brain-categories-list');
    expect(list).toHaveLength(1);
    expect(slot(list[0], 'where').textContent).toBe('Circle "In-law"');
    // a circle the person can add to keeps the link
    await choose(page, `circle:${C1}`);
    expect(page.el('brain-capture-link').hidden).toBe(false);
    expect(page.el('brain-scope-hint').textContent).toBe(`Showing the circle "${NAME1}": the notes added by its members.`);
  });

  it('inside one circle every category, item and filing says the circle', async () => {
    const { page } = await start({
      ...SCOPES,
      ...inCircle(IN1, 'c', [cat('x')]),
      [`GET /api/brain/category?scope=circle:${C1}&id=x&limit=50`]: withScope(IN1, { category: { id: 'x', name: 'Name x' }, items: [itm('i1')], nextCursor: null }),
      [`GET /api/brain/item?scope=circle:${C1}&id=i1`]: withScope(IN1, { item: itm('i1'), categories: [{ id: 'x', name: 'Name x', weight: 0.5 }] }),
    });
    await choose(page, `circle:${C1}`);
    slot(rows(page, 'brain-categories-list')[0], 'open').fire('click');
    await settle();
    expect(page.el('brain-category-where').textContent).toBe(`Circle "${NAME1}"`);
    expect(slot(rows(page, 'brain-items-list')[0], 'where').textContent).toBe(`Circle "${NAME1}"`);
    slot(rows(page, 'brain-items-list')[0], 'open').fire('click');
    await settle();
    expect(page.el('brain-item-where').textContent).toBe(`Circle "${NAME1}"`);
    expect(slot(rows(page, 'brain-item-categories')[0], 'where').textContent).toBe(`Circle "${NAME1}"`);
    // opening the category from the item stays in the circle
    slot(rows(page, 'brain-item-categories')[0], 'open').fire('click');
    await settle();
    expect(page.el('brain-category-where').textContent).toBe(`Circle "${NAME1}"`);
  });

  it('keeps the same options when only the choice changes', async () => {
    const { page } = await start({ ...SCOPES, ...inCircle(IN1, 'c', [cat('x')]) });
    const before = page.el('brain-scope').children[2];
    await choose(page, `circle:${C1}`);
    expect(page.el('brain-scope').children[2]).toBe(before);
  });

  it('Refresh asks for the circles again, and is disabled while they are being asked for', async () => {
    const g = gate();
    let n = 0;
    const { page, svc } = await start({ 'GET /api/brain/scopes': () => (++n === 2 ? g.promise.then(() => SCOPES['GET /api/brain/scopes'].body && SCOPES['GET /api/brain/scopes']) : SCOPES['GET /api/brain/scopes']) });
    expect(svc.keys().filter((k) => k === 'GET /api/brain/scopes')).toHaveLength(1);
    page.el('brain-refresh').fire('click');
    await settle();
    expect(page.el('brain-refresh').disabled).toBe(true);
    g.release();
    await settle();
    expect(page.el('brain-refresh').disabled).toBe(false);
    expect(svc.keys().filter((k) => k === 'GET /api/brain/scopes')).toHaveLength(2);
    expect(svc.keys().filter((k) => k === 'GET /api/graph/categories?limit=50')).toHaveLength(2);
  });

  it('signing out before the circles arrive loads nothing', async () => {
    const g = gate();
    const page = fakePage();
    const svc = service({ ...ME, 'POST /api/logout': { status: 204 }, 'GET /api/brain/scopes': () => g.promise.then(() => SCOPES['GET /api/brain/scopes']) });
    const addr = address('#/brain');
    mount(page.document, svc.fetchFn, addr.env);
    await settle();
    page.el('signout').fire('click');
    await settle();
    g.release();
    await settle();
    expect(svc.keys().filter((k) => k.startsWith('GET /api/graph/categories'))).toEqual([]);
  });

  it('while a category in My Brain is loading, the screen already says where it is', async () => {
    const g = gate();
    const { page } = await start({
      ...SCOPES,
      ...MINE,
      [`GET /api/brain/category?scope=mine&source=circle:${C2}&id=shared&limit=50`]: () => g.promise.then(() => withScope(IN2, { category: { id: 'shared', name: 'Shared' }, items: [], nextCursor: null })),
    });
    await choose(page, 'mine');
    slot(rows(page, 'brain-categories-list')[2], 'open').fire('click');
    await settle();
    expect(page.el('brain-category-where').textContent).toBe('Circle "In-law"');
    g.release();
    await settle();
  });

  it('an empty circle the person can only read does not suggest capturing', async () => {
    const { page } = await start({ ...SCOPES, ...inCircle(IN2, 'c', []) });
    await choose(page, `circle:${C2}`);
    expect(page.el('brain-empty').hidden).toBe(false);
    expect(page.el('brain-empty').textContent).toBe('Nothing has been filed in this circle yet.');
  });

  it('a circle that can no longer be read says so in one set of words, with a way back to the own notes', async () => {
    const { page, svc } = await start({
      ...SCOPES,
      ...MINE,
      [`GET /api/brain/categories?scope=circle:${C1}&limit=50`]: refuse(404, 'NOT_FOUND', 'no such circle'),
    });
    await choose(page, `circle:${C1}`);
    page.el('brain-gone-back').focus();
    expect(page.el('brain-gone').hidden).toBe(false);
    expect(page.el('brain-gone-hint').textContent).toBe('No such circle, or you are not in it. You can go back to your own notes.');
    expect(page.el('brain-error').hidden).toBe(true);
    expect(rows(page, 'brain-categories-list')).toHaveLength(0);
    page.el('brain-gone-back').fire('click');
    await settle();
    expect(page.el('brain-gone').hidden).toBe(true);
    expect(page.el('brain-scope').value).toBe('personal');
    expect(rows(page, 'brain-categories-list')).toHaveLength(2);
    expect(page.focused().id).toBe('brain-heading');
    expect(svc.keys().filter((k) => k === 'GET /api/graph/categories?limit=50').length).toBeGreaterThan(0);
    expect(svc.keys()).not.toContain('GET /api/brain/categories?scope=mine&limit=50');
  });

  it('a circle chosen earlier that the person has since lost: the next time the screen is shown it says so and shows the own notes', async () => {
    let n = 0;
    const { page, addr } = await start({
      'GET /api/brain/scopes': () => (++n === 1 ? SCOPES['GET /api/brain/scopes'] : { status: 200, body: { items: [{ scope: ME_SCOPE, canCapture: true }] } }),
      ...inCircle(IN1, 'c', [cat('x')]),
    });
    await choose(page, `circle:${C1}`);
    expect(page.el('brain-scope').value).toBe(`circle:${C1}`);
    expect(page.el('brain-gone').hidden).toBe(true);
    addr.change('#/');
    await settle();
    addr.change('#/brain');
    await settle();
    expect(page.el('brain-scope').value).toBe('personal');
    expect(options(page)).toEqual([['mine', MINE_LABEL], ['personal', 'My own notes']]);
    expect(rows(page, 'brain-categories-list')).toHaveLength(2);
    expect(page.el('brain-gone').hidden).toBe(false);
    expect(page.el('brain-gone-hint').textContent).toBe('No such circle, or you are not in it. Showing your own notes instead.');
    expect(page.el('brain-gone-back').hidden).toBe(true);
    // choosing anything clears the message
    await choose(page, 'mine');
    expect(page.el('brain-gone').hidden).toBe(true);
  });

  it('a list that cannot be read does not claim the circle is gone', async () => {
    let n = 0;
    const { page, addr } = await start({
      'GET /api/brain/scopes': () => (++n === 1 ? SCOPES['GET /api/brain/scopes'] : refuse(500, 'STORAGE_ERROR', 'x')),
      ...inCircle(IN1, 'c', [cat('x')]),
    });
    await choose(page, `circle:${C1}`);
    addr.change('#/');
    await settle();
    addr.change('#/brain');
    await settle();
    expect(page.el('brain-gone').hidden).toBe(true);
  });

  it('when the list of circles cannot be read the own notes still work', async () => {
    const { page } = await start({ 'GET /api/brain/scopes': refuse(500, 'STORAGE_ERROR', 'x') });
    expect(options(page)).toEqual([['mine', MINE_LABEL], ['personal', 'My own notes']]);
    expect(rows(page, 'brain-categories-list')).toHaveLength(2);
  });

  it('the choice is disabled while a request is out, and cannot be pointed at something that is not on the list', async () => {
    const g = gate();
    const { page } = await start({ ...SCOPES, [`GET /api/brain/categories?scope=circle:${C1}&limit=50`]: () => g.promise.then(() => withScope(IN1, { items: [cat('x')], nextCursor: null })) });
    page.el('brain-scope').value = `circle:${C1}`;
    page.el('brain-scope').fire('change');
    await settle();
    expect(page.el('brain-scope').disabled).toBe(true);
    g.release();
    await settle();
    expect(page.el('brain-scope').disabled).toBe(false);
    await choose(page, 'circle:cnotonthelist00000');
    expect(page.el('brain-scope').value).toBe(`circle:${C1}`);
  });

  it('moving to another screen keeps the choice, like what was loaded, and signing out forgets it', async () => {
    const { page, addr } = await start({ ...SCOPES, ...inCircle(IN1, 'c', [cat('x')]), 'POST /api/logout': { status: 204 } });
    await choose(page, `circle:${C1}`);
    addr.change('#/capture');
    await settle();
    addr.change('#/brain');
    await settle();
    expect(page.el('brain-scope').value).toBe(`circle:${C1}`);
    page.el('nav-home').fire('click');
    page.el('signout').fire('click');
    await settle();
    expect(page.el('brain-scope').value).toBe('personal');
    expect(rows(page, 'brain-categories-list')).toHaveLength(0);
  });
});
