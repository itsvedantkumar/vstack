// node --test inspo.test.mjs
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { show } from './inspo.mjs';

const folder = mkdtempSync(join(tmpdir(), 'inspo-test-'));
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const items = [
  { name: 'Blue <b>', image: 'one.png', link: 'https://example.com/' },
  { name: 'Green', image: 'one.png', link: 'javascript:alert(1)' },
];
writeFileSync(join(folder, 'one.png'), PNG);
writeFileSync(join(folder, 'board.json'), JSON.stringify({ title: 'Test', items }));

test('the page is shown to this Mac only, and votes and words come back per picture', async () => {
  let opened;
  const url = new Promise((resolve) => (opened = resolve));
  const answer = show(join(folder, 'board.json'), join(folder, 'answer'), opened);
  const address = await url;
  const page = await fetch(address).then((response) => response.text());
  assert.match(page, /Blue &lt;b&gt;/);
  assert.doesNotMatch(page, /javascript:alert/);
  assert.equal((await fetch(`${address}image/0`)).headers.get('content-type'), 'image/png');
  assert.equal((await fetch(`${address}image/9`)).status, 404);
  assert.equal((await fetch(new URL('/wrong/', address))).status, 404);
  const { port } = new URL(address);
  const foreign = await new Promise((resolve) =>
    request({ port, host: '127.0.0.1', path: new URL(address).pathname, headers: { host: 'evil.example' } }, ({ statusCode }) => resolve(statusCode)).end());
  assert.equal(foreign, 404);

  const body = JSON.stringify({ answers: [{ vote: 'like', words: 'The rounded cards' }, { vote: null, words: '' }], overall: 'Calm' });
  assert.equal((await fetch(`${address}answer`, { method: 'POST', body })).status, 200);
  const expected = { items: [{ name: 'Blue <b>', vote: 'like', words: 'The rounded cards' }, { name: 'Green', vote: null, words: '' }], overall: 'Calm' };
  assert.deepEqual(await answer, expected);
  assert.deepEqual(JSON.parse(readFileSync(join(folder, 'answer', 'answer.json'), 'utf8')), expected);
});
