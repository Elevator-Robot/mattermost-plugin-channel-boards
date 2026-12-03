import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile, mkdir} from 'node:fs/promises';
import {build} from 'esbuild';
import {chromium} from '@playwright/test';

test('native board: creation, editing, moves, conflicts, lists, deletion, narrow layout', async () => {
    const browser = await chromium.launch({executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium', headless: true});
    try {
        const page = await browser.newPage({viewport: {width: 1360, height: 900}});
        const errors = [];
        page.on('pageerror', (e) => errors.push(e.message));
        const channel = 'a'.repeat(26);
        const board = {schema: 1, version: 0, channel_id: channel, name: 'Product Studio', can_edit: true,
            lists: [{id: 'todo', name: 'To Do'}, {id: 'doing', name: 'In Progress'}, {id: 'done', name: 'Done'}], cards: []};
        let failNext = false;
        await page.route('http://boards.test/**', async (route) => {
            const req = route.request();
            if (new URL(req.url()).pathname === '/') return route.fulfill({contentType: 'text/html', body: '<html><body><button id="launch">Open board</button><div id="root"></div></body></html>'});
            if (new URL(req.url()).pathname === '/api/v4/posts/source-post') return route.fulfill({json: {id: 'source-post', channel_id: channel, message: 'A task from our conversation'}});
            if (req.method() === 'POST') {
                assert.equal(req.headers()['x-csrf-token'], 'synthetic-csrf');
                const a = req.postDataJSON();
                if (failNext) {
                    failNext = false;
                    board.version++;
                    return route.fulfill({status: 409, json: {error: 'The board changed. Refresh before saving; your draft has been kept.'}});
                }
                assert.equal(a.version, board.version);
                if (a.kind === 'add_card') board.cards.push({id: `card-${board.version}`, title: a.title, description: a.description, list_id: a.list_id, updated_at: Date.now()});
                if (a.kind === 'edit_card') Object.assign(board.cards.find((c) => c.id === a.id), {title: a.title, description: a.description, list_id: a.list_id});
                if (a.kind === 'move_card') board.cards.find((c) => c.id === a.id).list_id = a.list_id;
                if (a.kind === 'delete_card') board.cards = board.cards.filter((c) => c.id !== a.id);
                if (a.kind === 'add_list') board.lists.push({id: `list-${board.version}`, name: a.title});
                if (a.kind === 'rename_list') board.lists.find((l) => l.id === a.list_id).name = a.title;
                if (a.kind === 'delete_list') board.lists = board.lists.filter((l) => l.id !== a.list_id);
                board.version++;
            }
            return route.fulfill({json: board});
        });
        await page.goto('http://boards.test/');
        await page.evaluate(() => {document.cookie = 'MMCSRF=synthetic-csrf; Path=/; SameSite=Lax';});
        const host = await build({
            stdin: {contents: `import React from 'react'; import ReactDOM from 'react-dom';
                window.React = React;
                window.registerPlugin = (id, plugin) => plugin.initialize({
                    registerRootComponent: Component => ReactDOM.render(React.createElement(Component), document.getElementById('root')),
                    registerMainMenuAction: (name, callback) => document.getElementById('launch').onclick = callback,
                    registerChannelHeaderButtonAction: (icon, callback, label) => {
                        const button = document.createElement('button');
                        button.id = 'header-board'; button.setAttribute('aria-label', label);
                        button.style.cssText = 'width:40px;height:40px;display:flex;align-items:center;justify-content:center;color:#26354a;background:#fff;border:0;border-radius:4px';
                        document.body.prepend(button);
                        ReactDOM.render(icon, button);
                        button.onclick = callback;
                    },
                    registerPostDropdownMenuAction: (name, callback) => { window.postAction = callback; }
                }, {getState: () => ({entities: {channels: {currentChannelId: '${channel}'}}})});`, resolveDir: process.cwd()},
            bundle: true, write: false, format: 'iife', define: {'process.env.NODE_ENV': '"production"'},
        });
        await page.addScriptTag({content: host.outputFiles[0].text});
        await page.addScriptTag({content: await readFile('dist/main.js', 'utf8')});
        const headerButton = page.getByRole('button', {name: 'Channel Boards', exact: true});
        const svg = headerButton.locator('svg');
        assert.equal(await svg.getAttribute('width'), '24');
        assert.equal(await svg.getAttribute('height'), '24');
        await mkdir('dist', {recursive: true});
        await headerButton.screenshot({path: 'dist/header-icon-light.png'});
        await headerButton.evaluate((button) => {button.style.color = '#e4e9f1'; button.style.background = '#182336';});
        await headerButton.screenshot({path: 'dist/header-icon-dark.png'});
        await headerButton.click();
        await page.getByRole('heading', {name: 'Product Studio'}).waitFor();
        await page.getByRole('button', {name: '+ Add card', exact: true}).first().click();
        await page.getByLabel('Title', {exact: true}).fill('Design our own board');
        await page.getByLabel('Description', {exact: true}).fill('No external task service. Everything stays in Mattermost.');
        await page.getByRole('button', {name: 'Save card', exact: true}).click();
        const card = page.locator('.cb-card').filter({hasText: 'Design our own board'});
        await card.waitFor();
        assert.equal(board.cards.length, 1);
        const doing = page.locator('.cb-list').filter({has: page.getByRole('heading', {name: 'In Progress', exact: true})});
        await card.dragTo(doing);
        await doing.locator('.cb-card').waitFor();
        assert.equal(board.cards[0].list_id, 'doing');
        await card.click();
        await page.getByLabel('Title', {exact: true}).fill('Ship native boards');
        failNext = true;
        await page.getByRole('button', {name: 'Save card', exact: true}).click();
        await page.getByRole('alert').waitFor();
        assert.equal(await page.getByLabel('Title', {exact: true}).inputValue(), 'Ship native boards');
        await page.getByRole('button', {name: 'Refresh', exact: true}).click();
        await page.getByRole('button', {name: 'Save card', exact: true}).click();
        await page.locator('.cb-card').filter({hasText: 'Ship native boards'}).waitFor();
        assert.equal(board.cards[0].title, 'Ship native boards');
        await page.getByRole('button', {name: '+ Add list', exact: true}).click();
        await page.getByLabel('List name').fill('Ideas');
        await page.getByRole('button', {name: 'Save list'}).click();
        const ideas = page.locator('.cb-list').filter({has: page.getByRole('heading', {name: 'Ideas', exact: true})});
        await ideas.waitFor();
        await ideas.getByRole('button', {name: 'Rename', exact: true}).click();
        await page.getByLabel('List name').fill('Backlog');
        await page.getByRole('button', {name: 'Save list'}).click();
        await page.getByRole('heading', {name: 'Backlog', exact: true}).waitFor();
        // Capture actual rendered desktop and narrow layouts.
        await mkdir('dist', {recursive: true});
        await page.screenshot({path: 'dist/board-preview.png'});
        await page.setViewportSize({width: 390, height: 844});
        await page.screenshot({path: 'dist/board-mobile-preview.png'});
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
        await page.setViewportSize({width: 1360, height: 900});
        await page.locator('.cb-list').filter({has: page.getByRole('heading', {name: 'Backlog', exact: true})}).getByRole('button', {name: 'Delete empty list'}).click();
        await page.getByRole('button', {name: 'Confirm delete'}).click();
        await page.getByRole('heading', {name: 'Backlog', exact: true}).waitFor({state: 'hidden'});
        await page.locator('.cb-card').click();
        await page.getByRole('button', {name: 'Delete card', exact: true}).click();
        assert.equal(board.cards.length, 1, 'delete requires confirmation');
        await page.getByRole('button', {name: 'Confirm delete'}).click();
        await page.locator('.cb-card').waitFor({state: 'hidden'});
        assert.equal(board.cards.length, 0);
        await page.evaluate(() => window.postAction('source-post'));
        await page.getByLabel('Title', {exact: true}).waitFor();
        assert.equal(await page.getByLabel('Title', {exact: true}).inputValue(), 'A task from our conversation');
        assert.match(await page.getByLabel('Description', {exact: true}).inputValue(), /\/_redirect\/pl\/source-post/);
        await page.getByRole('button', {name: 'Save card', exact: true}).click();
        await page.locator('.cb-card').waitFor();
        assert.equal(board.cards.length, 1);
        board.can_edit = false;
        await page.getByRole('button', {name: 'Refresh', exact: true}).click();
        await page.getByText('Read-only', {exact: true}).waitFor();
        assert.equal(await page.getByRole('button', {name: '+ Add list', exact: true}).isDisabled(), true);
        assert.equal(await page.getByRole('button', {name: '+ Add card', exact: true}).first().isDisabled(), true);
        await page.keyboard.press('Escape');
        assert.equal(await page.getByRole('dialog').count(), 0);
        assert.deepEqual(errors, []);
    } finally { await browser.close(); }
});
