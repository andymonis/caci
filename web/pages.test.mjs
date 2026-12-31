import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { PRIVACY_SHARED } from './circles-view.js';

// Guards on the files themselves (R-005 WA-NFR-02 to 04, 08): the page carries no inline code, nothing
// from another address, no way to turn text into markup and no browser storage. They read the real
// files, so a careless edit breaks the build.

const dir = dirname(fileURLToPath(import.meta.url));
const files = readdirSync(dir).filter((f) => !f.endsWith('.test.mjs') && !f.endsWith('.test-util.mjs'));
const read = (name) => readFileSync(join(dir, name), 'utf8');
const scripts = files.filter((f) => f.endsWith('.js'));
const html = read('index.html');
const css = read('style.css');
const tags = [...html.matchAll(/<([a-z][a-z0-9]*)\b([^>]*)>/gi)].map((m) => ({ name: m[1].toLowerCase(), attrs: m[2], text: m[0] }));
const attr = (tag, name) => new RegExp(`\\s${name}\\s*=\\s*"([^"]*)"`, 'i').exec(tag.attrs)?.[1];

/** Source with comments removed, so a sentence in a comment is not mistaken for code. */
function code(text) {
  return text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:\w"'`/])\/\/.*$/gm, '$1');
}

describe('the files', () => {
  it('are exactly these, which the service will list', () => {
    expect(files.sort()).toEqual(['agent-access-page.js', 'agent-access-session.js', 'agent-tokens-client.js', 'api-client.js', 'app.js', 'audience-view.js', 'brain-page.js', 'brain-session.js', 'brain-view.js', 'capture-page.js', 'capture-session.js', 'capture-view.js', 'chat-page.js', 'chat-session.js', 'chat-view.js', 'circle-chat-page.js', 'circle-page.js', 'circle-session.js', 'circles-client.js', 'circles-pages.js', 'circles-session.js', 'circles-view.js', 'closing-view.js', 'edition-view.js', 'entries-client.js', 'entries-page.js', 'fact-lists.js', 'facts-client.js', 'forms.js', 'grants-session.js', 'index.html', 'join-client.js', 'join-links-page.js', 'join-links-session.js', 'join-session.js', 'ledger-client.js', 'ledger-page.js', 'ledger-session.js', 'ledger-view.js', 'mount.js', 'notes-client.js', 'permissions.js', 'router.js', 'scope-session.js', 'session.js', 'settings-session.js', 'share-page.js', 'shared-page.js', 'shared-session.js', 'sharing-client.js', 'status-page.js', 'status-session.js', 'status-view.js', 'style.css', 'thread-view.js', 'type-view.js', 'user-app.js', 'user-circles.js', 'user-hooks.js', 'user-join.js', 'user-mount.js', 'user-style.css', 'user.html', 'view.js']);
  });

  it('all the scripts import only each other, by name, from the same folder', () => {
    for (const name of scripts) {
      for (const m of code(read(name)).matchAll(/\bimport\b[^'"]*['"]([^'"]+)['"]/g)) {
        expect(m[1], `${name} imports ${m[1]}`).toMatch(/^\.\/[a-z-]+\.js$/);
        expect(scripts, `${name} imports ${m[1]}`).toContain(m[1].slice(2));
      }
      expect(code(read(name)), name).not.toMatch(/\bimport\s*\(/); // no dynamic imports
    }
  });
});

describe('no way to turn text into markup or code', () => {
  const FORBIDDEN = [
    ['innerHTML', /\binnerHTML\b/],
    ['outerHTML', /\bouterHTML\b/],
    ['insertAdjacentHTML', /\binsertAdjacentHTML\b/],
    ['document.write', /\bdocument\s*\.\s*write(ln)?\b/],
    ['DOMParser', /\bDOMParser\b/],
    ['createContextualFragment', /\bcreateContextualFragment\b/],
    ['srcdoc', /\bsrcdoc\b/],
    ['eval', /\beval\s*\(/],
    ['new Function', /\bnew\s+Function\b/],
    ['Function(', /(^|[^.\w])Function\s*\(/],
    ['setTimeout with a string', /\bset(Timeout|Interval)\s*\(\s*['"`]/],
    ['createElement', /\bcreateElement(NS)?\b/],
    ['appendChild', /\b(appendChild|append|prepend|replaceWith|insertBefore)\s*\(/],
    ['javascript: URL', /javascript:/i],
  ];
  it.each(FORBIDDEN)('no script uses %s', (_name, pattern) => {
    for (const name of scripts) expect(code(read(name)), name).not.toMatch(pattern);
  });
});

describe('nothing is kept in the browser and nothing is sent anywhere else', () => {
  const FORBIDDEN = [
    ['localStorage', /\blocalStorage\b/],
    ['sessionStorage', /\bsessionStorage\b/],
    ['indexedDB', /\bindexedDB\b/],
    ['caches', /\bcaches\b/],
    ['cookieStore', /\bcookieStore\b/],
    ['document.cookie', /\bdocument\s*\.\s*cookie\b/],
    ['XMLHttpRequest', /\bXMLHttpRequest\b/],
    ['WebSocket', /\bWebSocket\b/],
    ['EventSource', /\bEventSource\b/],
    ['sendBeacon', /\bsendBeacon\b/],
    ['serviceWorker', /\bserviceWorker\b/],
    ['window.open', /\bwindow\s*\.\s*open\b/],
    ['location assignment', /\blocation\s*(\.\s*(href|assign|replace)\s*)?=[^=]/],
    ['console', /\bconsole\s*\./],
    ['an absolute URL', /['"`]\s*(https?:)?\/\/[a-z0-9]/i],
    ['a URL with a scheme', /['"`](https?|wss?|ftp|data|blob):/i],
  ];
  it.each(FORBIDDEN)('no script uses %s', (_name, pattern) => {
    for (const name of scripts) {
      if (name === 'api-client.js' && _name === 'a URL with a scheme') continue;
      expect(code(read(name)), name).not.toMatch(pattern);
    }
  });

  it('the only requests are to the account, circle and invitation routes, by path', () => {
    const paths = new Set();
    for (const name of scripts) for (const m of code(read(name)).matchAll(/['"`](\/[^'"`\s]*)['"`]/g)) paths.add(m[1]);
    expect([...paths].sort()).toEqual(['/api/brain', '/api/brain/categories', '/api/brain/category', '/api/brain/item', '/api/brain/scopes', '/api/capture/mode', '/api/capture/proposals/${p}', '/api/capture/proposals/${p}/approve', '/api/capture/proposals/${p}/reject', '/api/capture/propose', '/api/circles', '/api/circles/${c}', '/api/circles/${c}/editions', '/api/circles/${c}/editions/${l}', '/api/circles/${c}/entries', '/api/circles/${c}/entries/${h}/facts', '/api/circles/${c}/entries/${h}/notes', '/api/circles/${c}/entries/${h}/notes/${n}', '/api/circles/${c}/entries/${h}/person', '/api/circles/${c}/grants', '/api/circles/${c}/grants/${u}', '/api/circles/${c}/invitations', '/api/circles/${c}/invitations/${i}', '/api/circles/${c}/join-links', '/api/circles/${c}/join-links/${l}', '/api/circles/${c}/join-requests', '/api/circles/${c}/join-requests/${r}/approve', '/api/circles/${c}/join-requests/${r}/decline', '/api/circles/${c}/leave', '/api/circles/${c}/members', '/api/circles/${c}/members/${u}', '/api/circles/${c}/shared', '/api/circles/${c}/shared/${u}/categories', '/api/circles/${c}/shared/${u}/category', '/api/circles/${c}/shared/${u}/item', '/api/facts/reopen', '/api/facts/resolve', '/api/facts/type', '/api/facts/unresolve', '/api/facts/verbs', '/api/facts?${parts.join(', '/api/graph/categories', '/api/graph/category', '/api/graph/item', '/api/invitations', '/api/invitations/${i}/accept', '/api/invitations/${i}/decline', '/api/join', '/api/join-requests', '/api/join/preview', '/api/ledger${q.text}', '/api/ledger/source?scope=${text}&id=${encodeURIComponent(id)}', '/api/login', '/api/logout', '/api/me', '/api/me/agent-tokens', '/api/me/agent-tokens/${id}', '/api/me/password', '/api/register', '/api/status']);
  });
});

describe('the page', () => {

  it('is a complete, labelled document', () => {
    expect(html.startsWith('<!doctype html>')).toBe(true);
    expect(html).toMatch(/<html lang="[a-z-]+">/);
    expect(html).toMatch(/<meta charset="utf-8">/);
    expect(html).toMatch(/<meta name="viewport" content="width=device-width, initial-scale=1">/);
    expect(html).toMatch(/<title>[^<]+<\/title>/);
    expect(html).toMatch(/<noscript>[\s\S]*needs JavaScript[\s\S]*<\/noscript>/);
    expect(html).toMatch(/<h1>/);
    expect(html).toMatch(/<main>/);
  });

  it('has one script, a module, from the same address, and no inline code', () => {
    const scriptTags = tags.filter((t) => t.name === 'script');
    expect(scriptTags).toHaveLength(1);
    expect(attr(scriptTags[0], 'src')).toBe('/app.js');
    expect(attr(scriptTags[0], 'type')).toBe('module');
    expect(html).toMatch(/<script type="module" src="\/app\.js"><\/script>/);
    expect(html).not.toMatch(/<script[^>]*>\s*[^<\s]/); // nothing between the tags
  });

  it('has no inline style, no style element, and no event-handler attribute', () => {
    expect(tags.filter((t) => t.name === 'style')).toEqual([]);
    for (const t of tags) {
      expect(t.attrs, t.text).not.toMatch(/\sstyle\s*=/i);
      expect(t.attrs, t.text).not.toMatch(/\son[a-z]+\s*=/i);
    }
  });

  it('refers to nothing but files of the app by absolute path, plus the empty icon', () => {
    const served = new Set(['/app.js', '/style.css', '#/', '#/circles', '#/invitations', '#/status', '#/capture', '#/brain', '#/ledger']);
    for (const t of tags) {
      for (const name of ['src', 'href', 'action', 'formaction', 'poster', 'data', 'srcset', 'ping', 'cite', 'longdesc']) {
        const value = attr(t, name);
        if (value === undefined) continue;
        expect(served.has(value) || value === 'data:,', `${t.name} ${name}="${value}"`).toBe(true);
      }
    }
    expect(tags.filter((t) => ['iframe', 'frame', 'object', 'embed', 'base', 'applet', 'meta'].includes(t.name) && t.name !== 'meta')).toEqual([]);
    expect(html).not.toMatch(/http-equiv/i);
  });

  it('every form is a post with browser validation off, so a failed script can never put a password in an address', () => {
    const forms = tags.filter((t) => t.name === 'form');
    expect(forms).toHaveLength(9); // with the date form of each edition (R-029), in its template
    for (const f of forms) {
      expect(attr(f, 'method')).toBe('post');
      expect(f.attrs).toMatch(/\bnovalidate\b/);
      expect(attr(f, 'action')).toBeUndefined();
    }
  });

  it('starts with every screen hidden, so nothing shows without the script', () => {
    for (const id of ['screen-loading', 'screen-unreachable', 'screen-signed-out', 'screen-signed-in', 'signin-section', 'register-section']) {
      const tag = tags.find((t) => attr(t, 'id') === id);
      expect(tag, id).toBeDefined();
      expect(tag.attrs, id).toMatch(/\bhidden\b/);
    }
  });

  it('has unique ids, and every id and every aria-describedby reference points at something', () => {
    const ids = tags.map((t) => attr(t, 'id')).filter((id) => id !== undefined);
    expect(new Set(ids).size).toBe(ids.length);
    for (const t of tags) {
      for (const ref of (attr(t, 'aria-describedby') ?? '').split(/\s+/).filter(Boolean)) expect(ids, `${t.text} -> ${ref}`).toContain(ref);
      const forId = attr(t, 'for');
      if (forId !== undefined) expect(ids, `label for ${forId}`).toContain(forId);
    }
  });

  it('the note box and the status request box are labelled text areas with a name and a count that describes them', () => {
    const areas = tags.filter((t) => t.name === 'textarea');
    expect(areas.map((a) => attr(a, 'id')).sort()).toEqual(['capture-note', 'status-request']);
    const described = { 'capture-note': 'capture-count capture-note-error', 'status-request': 'status-count status-request-error' };
    for (const area of areas) {
      const id = attr(area, 'id');
      expect(attr(area, 'name'), id).toBeTruthy();
      expect(tags.some((t) => t.name === 'label' && attr(t, 'for') === id), id).toBe(true);
      expect(attr(area, 'aria-describedby'), id).toBe(described[id]);
    }
  });

  it('gives every field a visible label, a name and the right autocomplete value', () => {
    const labels = new Set(tags.filter((t) => t.name === 'label').map((t) => attr(t, 'for')));
    const inputs = tags.filter((t) => t.name === 'input' && Boolean(attr(t, 'id')));
    expect(inputs).toHaveLength(22);
    // the choice of who sees what is two radio buttons in a group with a legend, the one that shows less chosen, each with a line that explains it;
    // whether it repeats (R-029) is four in a group whose legend and hint describe them all, "Does not repeat" chosen
    const radios = inputs.filter((t) => attr(t, 'type') === 'radio');
    expect(radios.map((t) => [attr(t, 'id'), attr(t, 'name'), attr(t, 'value'), attr(t, 'aria-describedby')])).toEqual([
      ...['individual', 'shared'].map((v) => [`create-visibility-${v}`, 'visibility', v, `create-visibility-${v}-hint`]),
      ...['no', 'weekly', 'monthly', 'yearly'].map((v) => [`create-repeats-${v}`, 'repeats', v, undefined]),
    ]);
    expect(html).toMatch(/<fieldset class="field" aria-describedby="create-repeats-hint create-repeats-error">\s*<legend>Does it repeat\?<\/legend>/);
    expect(html).toMatch(/id="create-repeats-no"[^>]* checked>/);
    for (const v of ['weekly', 'monthly', 'yearly']) expect(html).not.toMatch(new RegExp(`id="create-repeats-${v}"[^>]* checked>`));
    expect(html).toMatch(/<select id="create-weekday" name="weekday"/);
    expect(html).toMatch(/<label for="create-weekday">Day of the week<\/label>/);
    expect(html).toMatch(/<legend>Who sees what<\/legend>/);
    expect(html).toMatch(/id="create-visibility-individual"[^>]* checked>/);
    expect(html).not.toMatch(/id="create-visibility-shared"[^>]* checked>/);
    const expected = {
      'signin-username': ['text', 'username'],
      'signin-password': ['password', 'current-password'],
      'register-username': ['text', 'username'],
      'register-displayName': ['text', 'name'],
      'register-email': ['email', 'email'],
      'register-password': ['password', 'new-password'],
      'create-name': ['text', 'off'],
      'create-description': ['text', 'off'],
      'rename-name': ['text', 'off'],
      'rename-description': ['text', 'off'],
      'invite-username': ['text', 'off'],
      'join-label': ['text', 'off'],
      'join-days': ['text', 'off'],
      'join-uses': ['text', 'off'],
      'create-visibility-individual': ['radio', 'off'],
      'create-visibility-shared': ['radio', 'off'],
      'create-repeats-no': ['radio', 'off'],
      'create-repeats-weekly': ['radio', 'off'],
      'create-repeats-monthly': ['radio', 'off'],
      'create-repeats-yearly': ['radio', 'off'],
      'create-first-edition': ['text', 'off'],
      'create-first-date': ['date', 'off'],
    };
    for (const input of inputs) {
      const id = attr(input, 'id');
      expect(labels.has(id), `${id} has a label`).toBe(true);
      expect(attr(input, 'name'), id).toBeTruthy();
      expect([attr(input, 'type'), attr(input, 'autocomplete')], id).toEqual(expected[id]);
    }
  });

  it('marks the places that report problems so they are announced, and lets the top message take the focus', () => {
    for (const id of ['signin-error', 'register-error']) {
      const tag = tags.find((t) => attr(t, 'id') === id);
      expect(attr(tag, 'role')).toBe('alert');
      expect(attr(tag, 'tabindex')).toBe('-1');
      expect(tag.attrs).toMatch(/\bhidden\b/);
    }
    for (const t of tags.filter((x) => /-(username|displayName|email|password)-error$/.test(attr(x, 'id') ?? ''))) expect(t.attrs, t.text).toMatch(/\bhidden\b/);
  });

  it('tells the person the first account becomes the administrator, and that the email is never mailed', () => {
    expect(html).toContain('The first account created on a new installation becomes the administrator.');
    expect(html).toContain('Nothing is ever sent to it.');
  });

  it('says the home page is temporary', () => {
    expect(html).toContain('This is a temporary home page.');
  });

  it('every button says whether it submits', () => {
    for (const b of tags.filter((t) => t.name === 'button')) expect(['button', 'submit'], b.text).toContain(attr(b, 'type'));
  });
});

describe('the templates and the address bar', () => {
  const templates = [...html.matchAll(/<template\b[^>]*\bid="([^"]+)"[^>]*>([\s\S]*?)<\/template>/g)].map((m) => ({ id: m[1], body: m[2] }));

  it('there are twenty-four row templates, with no ids (a clone would repeat them), no scripts, no handlers and no links of their own', () => {
    expect(templates.map((t) => t.id).sort()).toEqual(['audience-row-template', 'capture-conflict-template', 'capture-line-template', 'capture-op-template', 'capture-scope-option-template', 'category-row-template', 'circle-invitation-row-template', 'circle-row-template', 'closing-row-template', 'data-row-template', 'edition-row-template', 'invitation-row-template', 'item-category-row-template', 'item-row-template', 'join-link-row-template', 'join-request-row-template', 'level-row-template', 'member-row-template', 'my-request-row-template', 'new-edition-template', 'share-choice-template', 'share-row-template', 'shared-person-row-template', 'type-row-template']);
    for (const t of templates) {
      expect(t.body, t.id).not.toMatch(/\sid\s*=/i);
      expect(t.body, t.id).not.toMatch(/<script|\son[a-z]+\s*=|\sstyle\s*=|\shref\s*=|\ssrc\s*=/i);
    }
  });

  it('every slot the script fills exists in its template, and the other way round', () => {
    const sources = ['circles-pages.js', 'circle-page.js', 'capture-page.js', 'brain-page.js', 'share-page.js', 'shared-page.js', 'join-links-page.js', 'audience-view.js', 'edition-view.js', 'type-view.js', 'closing-view.js'].map((f) => code(read(f))).join('\n');
    const used = new Set([...sources.matchAll(/slot\((?:row|item), '([\w-]+)'\)/g)].map((m) => m[1]));
    expect(sources).toContain('slot(row, `opt-${r}`)'); // the four role options are filled in a loop
    expect(sources).toContain('[data-slot="text"]'); // the capture rows have one text slot, looked up by that name
    used.add('text');
    expect(sources).toContain('[data-slot="choice"]'); // a conflict's choice button (R-027 D15)
    used.add('choice');
    for (const r of ['owner', 'manager', 'member', 'observer']) used.add(`opt-${r}`);
    const inTemplates = new Set(templates.flatMap((t) => [...t.body.matchAll(/data-slot="([\w-]+)"/g)].map((m) => m[1])));
    expect([...used].sort()).toEqual([...inTemplates].sort());
  });

  it('the three tick boxes in templates are inside their labels, so the whole line is the label', () => {
    // one is "This closes: ..." (R-031), one "Start the 2028 edition" (R-029), beside its date, which is inside its own label
    const boxes = templates.flatMap((t) => [...t.body.matchAll(/<label>[\s\S]*?<input type="checkbox"[^>]*>[\s\S]*?<\/label>/g)]);
    expect(boxes).toHaveLength(3);
    expect(html).toMatch(/<label>Its date <span class="optional">\(optional\)<\/span> <input type="date" data-slot="date" autocomplete="off"><\/label>/);
    // and the one other input is an edition's date (R-029), inside its label too
    expect(templates.flatMap((t) => [...t.body.matchAll(/<input\b/g)])).toHaveLength(5);
    expect(html).toMatch(/<label>Date <input data-slot="input" type="date" autocomplete="off"><\/label>/);
  });

  it('only the entry point touches the address bar', () => {
    for (const name of scripts) {
      if (name === 'app.js' || name === 'user-app.js') continue;
      expect(code(read(name)), name).not.toMatch(/\blocation\b|\bhistory\b|\bhashchange\b/);
    }
    expect(code(read('app.js'))).toMatch(/window\.location\.hash/);
    expect(code(read('user-app.js'))).toMatch(/window\.location\.hash/);
  });

  it('the navigation and heading elements exist, and each heading can take the focus', () => {
    for (const id of ['home-heading', 'capture-heading', 'brain-heading', 'circles-heading', 'circle-heading', 'invitations-heading']) {
      const tag = tags.find((t) => attr(t, 'id') === id);
      expect(tag, id).toBeDefined();
      expect(attr(tag, 'tabindex'), id).toBe('-1');
    }
    expect(tags.find((t) => t.name === 'nav' && attr(t, 'aria-label') === 'Main')).toBeDefined();
  });

  it('says that a circle shares nothing by itself, that sharing is a choice, and that members see each other\'s names', () => {
    expect(html).toContain('Being in one shares nothing by itself: each person chooses what to share, and with whom.');
    expect(html).toContain('Sharing is read-only and goes one way.');
    expect(html).toContain('They are not told when you share or stop.');
    expect(PRIVACY_SHARED).toContain('Being in a circle shares nothing of your own by itself: you choose what to share, below.');
    expect(PRIVACY_SHARED).toContain("Everyone in this circle can see everyone's username and display name.");
    expect(html).toContain('It does not update by itself.');
  });
});

describe('the style sheet', () => {
  it('imports nothing and loads nothing from anywhere', () => {
    const text = code(css);
    expect(text).not.toMatch(/@import/i);
    expect(text).not.toMatch(/url\s*\(/i);
    expect(text).not.toMatch(/@font-face/i);
    expect(text).not.toMatch(/https?:/i);
    expect(text).not.toMatch(/expression\s*\(|(^|[\s;{])behavior\s*:|-moz-binding/i);
  });

  it('follows the system theme, shows keyboard focus, respects reduced motion, and copes with a narrow window', () => {
    expect(css).toMatch(/@media \(prefers-color-scheme: dark\)/);
    expect(css).toMatch(/:focus-visible/);
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\)/);
    expect(css).toMatch(/@media \(max-width: 20rem\)/);
    expect(css).toMatch(/\binput \{[^}]*min-height: 2\.75rem/); // a comfortable touch target
    expect(css).toMatch(/\bbutton \{[^}]*min-height: 2\.75rem/);
    expect(css).toMatch(/\[hidden\][^{]*\{[^}]*display: none !important/); // hidden really hides, whatever else sets display
  });

  it('says problems in words, not only in colour', () => {
    expect(css).toMatch(/\.error::before \{ content: "Problem: "/);
  });
});
