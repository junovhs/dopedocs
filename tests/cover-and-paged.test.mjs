import { afterAll, beforeAll, expect, test } from 'vitest';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { buildPackage } from './built-package.mjs';

const { chromium } = await import('playwright').catch(() => ({}));
let pkg, server, browser, url, buildStatic, validate;
const page = (id, title, blocks = []) => ({ id, title, question: `What is ${title}?`, answer: `${title} is one page of the example.`, blocks });
const tour = (points) => ({ kind: 'tour', image: { src: '/shot.png', alt: 'The window', width: 1600, height: 1000 }, points });
const docs = {
    title: 'The example manual', lead: 'Everything about the example.',
    entity: { name: 'Example', url: 'https://example.com', notToBeConfusedWith: [] },
    facts: {}, sections: [
        page('welcome', 'Welcome', [tour([{ x: 10, y: 20, title: 'The menu', text: 'Open **files** here.' }, { x: 90, y: 50, title: 'The canvas', text: 'Draw here.' }])]),
        { id: 'basics', title: 'Basics', children: [page('first', 'First steps', [{ kind: 'p', text: 'Go on to [Keys](#keys).' }]), page('keys', 'Keys', [{ kind: 'heading', text: 'More' }, { kind: 'keys', rows: [[['Ctrl', 'K'], 'Find'], ['Esc', 'Close']] }])] },
        { id: 'more', title: 'More', landing: page('about-more', 'About more'), children: [{ ...page('last', 'Last', [{ kind: 'heading', text: 'More' }]), keywords: ['keys'] }] },
    ],
};
const build = (options) => buildStatic(docs, { now: new Date('2026-12-25'), ...options });
const open = (html) => [...html.matchAll(/<details class="dd-nav-group"( open)?>/g)].map((m) => !!m[1]);

beforeAll(async () => {
    pkg = buildPackage();
    ({ buildStatic } = await import(pathToFileURL(join(pkg.scratch, 'dist/static.js')).href));
    ({ validate } = await import(pathToFileURL(join(pkg.scratch, 'dist/schema.js')).href));
    server = createServer((req, res) => {
        const module = req.url.startsWith('/modules/');
        res.setHeader('Content-Type', module ? 'text/javascript' : req.url === '/style.css' ? 'text/css' : 'text/html');
        if (module) return res.end(readFileSync(join(pkg.scratch, 'dist', req.url.slice('/modules/'.length))));
        if (req.url === '/style.css') return res.end(readFileSync(join(pkg.scratch, 'styles/dopedocs.css')));
        res.end(`<link rel="stylesheet" href="/style.css"><div id="host"></div><script type="module">
            import { mountPanel } from '/modules/panel.js';
            window.panel = mountPanel(document.getElementById('host'), ${JSON.stringify(docs)}, { paged: true, syncUrl: false });
        </script>`);
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    url = `http://127.0.0.1:${server.address().port}`;
    if (chromium) browser = await chromium.launch({ headless: true });
}, 30000);
afterAll(async () => {
    await browser?.close();
    if (server) await new Promise((resolve) => server.close(resolve));
    pkg?.cleanup();
});

test('a cover lists every page and the whole document moves to /docs/all/', () => {
    const out = build({ index: 'cover' });
    const front = out['docs/index.html'];
    for (const id of ['welcome', 'first', 'keys', 'about-more', 'last']) expect(front).toContain(`href="/docs/${id}/" data-dd-link`);
    expect(front).not.toContain('Go on to');
    expect(front).toContain('<link rel="canonical" href="https://example.com/docs/">');
    const whole = out['docs/all/index.html'];
    expect(whole).toContain('Go on to');
    expect(whole).toContain('<link rel="canonical" href="https://example.com/docs/all/">');
    expect(out['docs/first/index.html']).toContain('<a class="dd-pager-all" href="/docs/all/">');
    expect(out['sitemap.xml']).toContain('<loc>https://example.com/docs/all/</loc>');
    expect(() => buildStatic({ ...docs, sections: [page('all', 'All')] }, { index: 'cover' })).toThrow(/"all"/);
    // Without the option nothing moves.
    expect(build({})['docs/all/index.html']).toBeUndefined();
    expect(build({})['docs/index.html']).toContain('Go on to');
});

test('a focused rail opens only the chapter being read', () => {
    expect(open(build({ rail: 'focused' })['docs/keys/index.html'])).toEqual([true, false]);
    expect(open(build({ rail: 'focused' })['docs/about-more/index.html'])).toEqual([false, true]);
    expect(open(build({})['docs/keys/index.html'])).toEqual([true, true]);
});

test('a tour numbers its points and refuses a point outside the picture', () => {
    const html = build({})['docs/welcome/index.html'];
    expect(html).toContain('style="left:10%;top:20%" aria-hidden="true">1</span>');
    expect(html).toContain('Open <strong>files</strong> here.');
    const bad = { ...docs, sections: [page('welcome', 'Welcome', [tour([{ x: 120, y: 5, title: 'Gone', text: 'Off the edge.' }])])] };
    expect(validate(bad).map((f) => f.code)).toEqual(['invalid-tour']);
});

test('a list of keys is one press with a cap for each', () => {
    const html = build({})['docs/keys/index.html'];
    expect(html).toContain('<kbd class="dd-chord"><kbd>Ctrl</kbd><kbd>K</kbd></kbd><span>Find</span>');
    expect(html).toContain('<kbd>Esc</kbd><span>Close</span>');
});

test.skipIf(!chromium)('the paged panel shows one page, follows links and reopens where it was', async () => {
    const tab = await browser.newPage();
    const errors = [];
    tab.on('pageerror', (e) => errors.push(e.message));
    await tab.goto(url);
    await tab.waitForFunction(() => !!window.panel);
    const seen = () => tab.evaluate(() => [...document.querySelectorAll('.dd-front, .dd-section')].filter((e) => e.checkVisibility()).map((e) => e.dataset.ddPage || 'front'));
    await tab.evaluate(() => window.panel.open());
    expect(await seen()).toEqual(['front']);
    await tab.click('.dd-chapter a[data-dd-link="first"]');
    expect(await seen()).toEqual(['first']);
    await tab.click('.dd-section a[data-dd-link="keys"]');
    expect(await seen()).toEqual(['keys']);
    expect(await tab.evaluate(() => [...document.querySelectorAll('[data-dd-group]')].map((g) => g.open))).toEqual([true, false]);
    await tab.click('.dd-pager a[rel="next"]');
    expect(await seen()).toEqual(['about-more']);
    await tab.evaluate(() => { window.panel.close(); window.panel.open(); });
    expect(await seen()).toEqual(['about-more']);
    await tab.click('[data-dd-front]');
    expect(await seen()).toEqual(['front']);
    expect(errors).toEqual([]);
    await tab.close();
});

test.skipIf(!chromium)('the panel shares no id with its host or between its pages, and a heading keeps its address', async () => {
    const tab = await browser.newPage();
    // The host is an app with a window of its own called "welcome", which hides its bar while that window is open.
    await tab.route(`${url}/docs/last/`, async (route) => {
        const body = (await (await route.fetch({ url })).text()).replace(', syncUrl: false', '');
        await route.fulfill({ contentType: 'text/html', body: `<style>body:has(#welcome:not([hidden])) #bar { display: none }</style><div id="welcome" hidden></div><div id="bar">Bar</div>${body}` });
    });
    await tab.goto(`${url}/docs/last/#more`);
    await tab.waitForFunction(() => !!window.panel);
    expect(await tab.evaluate(() => {
        const ids = [...document.querySelectorAll('[id]')].map((e) => e.id);
        return ids.filter((id, i) => ids.indexOf(id) !== i);
    })).toEqual([]);
    expect(await tab.locator('#bar').evaluate((e) => getComputedStyle(e).display)).toBe('block');
    expect(await tab.evaluate(() => window.panel.activeId)).toBe('last');
    expect(tab.url()).toBe(`${url}/docs/last/#more`);
    await tab.evaluate(() => window.panel.open('keys'));
    const link = tab.locator('[data-dd-page="keys"] .dd-heading-link');
    expect(await link.getAttribute('href')).toBe('/docs/keys/#more');
    await link.click();
    expect(tab.url()).toBe(`${url}/docs/keys/#more`);
    expect(await tab.evaluate(() => window.panel.activeId)).toBe('keys');
    await tab.close();
});

test.skipIf(!chromium)('search puts the page about a word before pages that only mention it', async () => {
    const tab = await browser.newPage();
    const found = async () => {
        await tab.locator('.dd-search-input').fill('keys');
        return tab.locator('.dd-search-results a').allTextContents();
    };
    const best = ['Keys', 'Last', 'First steps'];
    await tab.goto(url);
    await tab.waitForFunction(() => window.panel);
    await tab.evaluate(() => window.panel.open());
    expect(await found()).toEqual(best);
    const out = build({ search: true });
    await tab.setContent(out['docs/welcome/index.html'].replace(/<script src[^>]*><\/script>/g, ''));
    await tab.addScriptTag({ content: out['docs/search.js'] });
    expect(await found()).toEqual(best);
    await tab.close();
});
