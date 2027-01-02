// A page of inspirations the owner looks at and comments on.
//   node inspo.mjs board.json [folder]   opens the page, waits, prints his answer as JSON
// board.json: { "title": "...", "items": [{ "name", "image", "link", "note" }] }, images as
// paths next to board.json. answer.json is saved in the folder (default: "answer" next to
// board.json). The boxes are plain text fields: he dictates into them with his own app.
import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { basename, dirname, extname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

const run = promisify(execFile);
const MOST_BYTES = 1024 * 1024;
const TYPES = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif' };

const escape = (text = '') => String(text).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

const pageOf = ({ title, items }) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escape(title)}</title>
<style>
  * { box-sizing: border-box; margin: 0; }
  body { max-width: 1200px; margin: 0 auto; padding: 32px 24px 140px; color: #1b1f24; background: #fff; font: 16px/1.5 system-ui, sans-serif; }
  h1 { font-size: 24px; } h2 { font-size: 20px; } p { color: #555d66; }
  section { margin-top: 48px; }
  .head { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 16px; margin-bottom: 14px; }
  .head div { flex: 1; }
  a { color: #1a4fb4; }
  img { display: block; width: 100%; border: 1px solid #d5d9de; border-radius: 10px; }
  button, label, textarea { font: inherit; }
  button, label { font-weight: 500; cursor: pointer; }
  label { display: inline-flex; align-items: center; gap: 6px; padding: 8px 14px; border: 1px solid #c4cad2; border-radius: 10px; }
  label:has(:checked) { border-color: #1a4fb4; background: #e9f0fd; }
  textarea { display: block; width: 100%; min-height: 84px; margin-top: 12px; padding: 10px 12px; border: 1px solid #8a929c; border-radius: 10px; resize: vertical; field-sizing: content; }
  .bar { position: fixed; right: 0; bottom: 0; left: 0; display: flex; justify-content: center; align-items: center; gap: 14px; padding: 16px; border-top: 1px solid #d5d9de; background: #fff; }
  .bar button { height: 48px; padding: 0 22px; border: 1px solid #1a4fb4; border-radius: 12px; background: #1a4fb4; color: #fff; }
  :focus-visible { outline: 3px solid #1a4fb4; outline-offset: 2px; }
</style></head><body>
<h1>${escape(title)}</h1>
<p>Click a box and type or dictate what you like and don't like. Leave any box empty.</p>
${items.map((item, i) => `<section data-item="${i}">
  <div class="head"><div><h2>${i + 1}. ${escape(item.name)}</h2><p>${escape(item.note)}</p></div>
    <label><input type="radio" name="v${i}" value="like">Like</label><label><input type="radio" name="v${i}" value="no">Not for me</label>
    ${/^https?:/.test(item.link ?? '') ? `<a href="${escape(item.link)}" target="_blank" rel="noopener noreferrer">Open it</a>` : ''}</div>
  <img src="image/${i}" alt="${escape(item.name)}">
  <textarea aria-label="About ${escape(item.name)}" placeholder="What do you like or not like here?"></textarea></section>`).join('\n')}
<section><h2>Anything else</h2><textarea id="overall" aria-label="Anything else" placeholder="What should ours be like?"></textarea></section>
<div class="bar"><span id="state" role="status"></span><button id="done">Done</button></div>
<script>
const done = document.querySelector('#done'), state = document.querySelector('#state');
const cards = [...document.querySelectorAll('[data-item]')];
done.onclick = async () => {
  done.disabled = true;
  const answers = cards.map((card) => ({ vote: card.querySelector('input:checked')?.value ?? null, words: card.querySelector('textarea').value.trim() }));
  const body = JSON.stringify({ answers, overall: document.querySelector('#overall').value.trim() });
  const sent = await fetch('answer', { method: 'POST', body }).then(({ ok }) => ok, () => false);
  state.textContent = sent ? 'Got it. You can close this page.' : 'That did not arrive. Press Done again.';
  done.disabled = sent;
};
</script></body></html>`;

/** Serves the page to this Mac only and resolves with the answer. */
export async function show(boardFile, folder, open = (url) => run('open', [url])) {
  const board = JSON.parse(readFileSync(boardFile, 'utf8'));
  const from = dirname(resolve(boardFile));
  const key = randomBytes(16).toString('hex');
  mkdirSync(folder, { recursive: true });
  const { promise, resolve: finish } = Promise.withResolvers();
  const server = createServer(async (request, response) => {
    const end = (status, type = 'text/plain', body = '') => response.writeHead(status, { 'content-type': type, 'cache-control': 'no-store' }).end(body);
    const { port } = server.address();
    const [, given, ...rest] = request.url.split('/');
    if (request.headers.host !== `127.0.0.1:${port}` || given !== key) return end(404);
    const path = rest.join('/');
    try {
      if (request.method === 'GET' && path === '') return end(200, 'text/html; charset=utf-8', pageOf(board));
      const image = request.method === 'GET' && /^image\/(\d+)$/.exec(path);
      if (image && board.items[image[1]]) {
        const file = resolve(from, board.items[image[1]].image);
        return TYPES[extname(file).toLowerCase()] ? end(200, TYPES[extname(file).toLowerCase()], readFileSync(file)) : end(404);
      }
      if (request.method !== 'POST' || path !== 'answer') return end(404);
      const chunks = [];
      let size = 0;
      for await (const chunk of request) {
        size += chunk.length;
        if (size > MOST_BYTES) return end(413);
        chunks.push(chunk);
      }
      const { answers, overall } = JSON.parse(Buffer.concat(chunks));
      const answer = { items: board.items.map(({ name }, i) => ({ name, ...answers[i] })), overall };
      writeFileSync(join(folder, 'answer.json'), `${JSON.stringify(answer, null, 2)}\n`);
      response.once('finish', () => finish(answer));
      end(200);
    } catch (error) {
      console.error(error.message);
      if (!response.headersSent) end(500);
    }
  });
  await new Promise((ready) => server.listen(0, '127.0.0.1', ready));
  await open(`http://127.0.0.1:${server.address().port}/${key}/`);
  const answer = await promise;
  server.close();
  server.closeAllConnections();
  return answer;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [board, folder] = process.argv.slice(2);
  if (!board) {
    console.error(`usage: node ${basename(process.argv[1])} board.json [folder]`);
    process.exit(2);
  }
  console.log(JSON.stringify(await show(board, folder ?? join(dirname(resolve(board)), 'answer')), null, 2));
}
