import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { checkRepo } from './repo-check.mjs'

const CLI = fileURLToPath(new URL('./repo-check.mjs', import.meta.url))
const root = mkdtempSync(join(tmpdir(), 'repo-check-'))
after(() => rmSync(root, { recursive: true, force: true }))
process.env.REPO_CHECK_REDACTIONS = join(root, 'absent.tsv')
process.env.REPO_CHECK_REDACT_BIN = join(root, 'absent')

const SENTENCE = 'Tool turns a folder of notes into one small searchable web page.'
const IMAGE = '![The search page](docs/shot.png)'
const LICENCE = '[MIT](LICENSE)'
const page = (...parts) => ['# Tool', SENTENCE, IMAGE, ...parts, LICENCE].join('\n\n') + '\n'

let count = 0
/** A repo folder named `tool`; `files` overrides the good defaults, null removes one. */
function repo(files = {}) {
  const dir = join(root, String(count++), 'tool')
  const all = {
    'README.md': page(), LICENSE: 'MIT', 'docs/shot.png': '', 'SECURITY.md': 'x', 'CONTRIBUTING.md': 'x', ...files,
  }
  mkdirSync(dir, { recursive: true })
  for (const [name, text] of Object.entries(all)) {
    if (text === null) continue
    mkdirSync(dirname(join(dir, name)), { recursive: true })
    writeFileSync(join(dir, name), text)
  }
  return dir
}
const git = (dir, ...args) => execFileSync('git', ['-C', dir, ...args])

const GOOD_REMOTE = {
  description: 'A tool', homepageUrl: '', usesCustomOpenGraphImage: true,
  repositoryTopics: { totalCount: 5 }, releases: { nodes: [{ isDraft: false }] },
}
const gh = async () => JSON.stringify({ data: { repository: GOOD_REMOTE } })
const run = (files, options, deps) => checkRepo(repo(files), { kind: 'tool', ...options }, { gh, ...deps })
const of = (faults, rule) => faults.filter((f) => f.rule === rule)
const readme = async (text, rule, options, files) => of(await run({ 'README.md': text, ...files }, options), rule)

/** `bad` READMEs give the rule at least once, `good` ones never. */
function rule(id, { bad = [], good = [], options, files }) {
  test(id, async () => {
    for (const text of bad) assert.notEqual((await readme(text, id, options, files)).length, 0, `no ${id} for:\n${text}`)
    for (const text of good) assert.deepEqual(await readme(text, id, options, files), [], `false ${id} for:\n${text}`)
  })
}

const words = (n) => Array(n).fill('word').join(' ')
const fence = (text, lang = 'sh') => '```' + lang + '\n' + text + '\n```'

test('a good page has no faults, for every kind', async () => {
  for (const kind of ['app', 'tool', 'config']) assert.deepEqual(await run({}, { kind }), [])
})

test('readme-missing', async () => {
  assert.equal(of(await run({ 'README.md': null }), 'readme-missing').length, 1)
  assert.deepEqual(await run({ 'README.md': null, 'readme.md': page() }), [])
})

rule('first-screen', {
  bad: [
    `# Something else\n\n${SENTENCE}\n`,
    `${SENTENCE}\n`,
    '# Tool\n\nToo short.\n',
    `# Tool\n\n${words(36)}.\n`,
    `# Tool\n\n${'- item\n'.repeat(30)}\n${SENTENCE}\n`,
    `${'- item\n'.repeat(30)}\n# Tool\n\n${SENTENCE}\n`,
    `# Tool\n\n${fence(words(12))}\n`,
  ],
  good: [
    page(),
    `<h1 align="center">\n  Tool\n</h1>\n<p align="center">${SENTENCE}</p>\n`,
    `<h1><img src="docs/shot.png" alt="Tool"></h1>\n\n${SENTENCE}\n`,
    `T-o-o-l: the long name\n===\n\nShort. ${SENTENCE} Short again.\n`,
    '# Tool\n\nTool turns a [folder](docs) of `notes` into one\nsmall page.\n',
  ],
})
test('first-screen takes the name from package.json, pyproject.toml or the git remote', async () => {
  const text = page().replace('# Tool', '# My App')
  assert.equal((await readme(text, 'first-screen')).length, 1)
  assert.deepEqual(await readme(text, 'first-screen', {}, { 'package.json': '{"name":"@me/my-app"}' }), [])
  assert.deepEqual(await readme(text, 'first-screen', {}, { 'pyproject.toml': '[project]\nname = "my_app"\n' }), [])
  const dir = repo({ 'README.md': text })
  git(dir, 'init', '-q')
  git(dir, 'remote', 'add', 'origin', 'git@github.com:me/my-app.git')
  assert.deepEqual(await checkRepo(dir, { kind: 'tool' }), [])
})

test('visual-first-screen', async () => {
  const shot = (lines) => `# Tool\n${'\n'.repeat(lines)}${IMAGE}\n`
  const code = (lines) => `# Tool\n${'\n'.repeat(lines)}${fence('tool .')}\n`
  const badge = '# Tool\n\n[![CI](https://img.shields.io/badge/a-b-c)](x)\n'
  const count = async (text, kind) => (await readme(text, 'visual-first-screen', { kind })).length
  assert.equal(await count(shot(38), 'app'), 0)
  assert.equal(await count(shot(39), 'app'), 1)
  assert.equal(await count(code(3), 'app'), 1)
  assert.equal(await count(badge, 'app'), 1)
  assert.equal(await count('# Tool\n\n<img src="docs/shot.png" alt="x">\n', 'app'), 0)
  assert.equal(await count(shot(58), 'tool'), 0)
  assert.equal(await count(code(58), 'tool'), 0)
  assert.equal(await count(code(59), 'tool'), 1)
  assert.equal(await count('# Tool\n', 'config'), 0)
})

rule('link-dead-local', {
  bad: [
    '[a](docs/none.md)', '![a](none.png)', '<img src="none.png" alt="a">', '<a href="none.md">a</a>',
    '[a][ref]\n\n[ref]: none.md', '[a](Docs/shot.png)', '[a](docs/SHOT.png)', '[![a](none.png)](docs)', '[a](../none)',
    '<picture><source srcset="docs/shot.png 1x, none.png 2x"></picture>',
  ],
  good: [
    '[a](docs/shot.png)', '[a](/docs/shot.png "title")', '[a](./docs/)', '[a](<docs/a b.md>)', '[a](docs/a%20b.md)',
    '[a](docs/a_(b).md)', '[a](docs/shot.png?raw=true)', '[a](https://none.test/x)', '[a](mailto:a@example.com)', '[issues](../../issues)',
    '`[a](none.md)`', fence('[a](none.md)', 'md'), '~~~md\n```\n[a](none.md)\n~~~', '<!-- [a](none.md)\n\n[b](none.md) -->',
    'text\n\n    [a](none.md)\n', '``a ` [b](none.md)``', '1. step\n\n   ```md\n   [a](none.md)\n   ```', '<pre>[a](none.md)</pre>',
  ],
  files: { 'docs/a b.md': '', 'docs/a_(b).md': '' },
})
test('a dead link is reported on its own line', async () => {
  const [fault] = await readme(page('[a](none.md)'), 'link-dead-local')
  assert.deepEqual([fault.file, fault.line], ['README.md', 7])
})

rule('anchor-dead', {
  bad: ['## A\n\n[a](#b)', '## A\n\n[a](#a-1)', '[a](docs/x.md#none)', '```md\n## B\n```\n\n[a](#b)', '<a href="#none">a</a>'],
  good: [
    '## A\n\n## A\n\n[a](#a) [a](#a-1)',
    '## What\'s `<new>` & snake_case?\n\n[a](#whats-new--snake_case)',
    '## [Linked](docs) *title*\n\n[a](#linked-title)',
    '## 🚀 Go\n\n[a](#-go)',
    '## :rocket: Go bg\\_color <!-- toc -->\n\n[a](#rocket-go-bg_color-)',
    '## Über uns\n\n[a](#über-uns) [a](#%C3%BCber-uns)',
    'Set\n---\n\n[a](#set)',
    '<h2 align="center">In HTML</h2>\n\n[a](#in-html)',
    '<a id="here"></a><a name="There"></a>\n\n[a](#here) [a](#There)',
    '[a](docs/x.md#deep-part) [a](docs/shot.png#none) [a](#)',
    '`[a](#none)`',
  ],
  files: { 'docs/x.md': '---\ntitle: x\n---\n\n### Deep part\n' },
})

rule('img-alt', {
  bad: ['![](docs/shot.png)', '![ ](docs/shot.png)', '<img src="docs/shot.png">', '![][s]\n\n[s]: docs/shot.png', '<img\n src="docs/shot.png"\n>'],
  good: [IMAGE, '<img src="docs/shot.png" alt="">', '![`tool` running](docs/shot.png)', '`![](x)`', fence('<img src="x">', 'html')],
})

rule('tell-emoji-heading', {
  bad: ['# 🚀 Tool', '## Setup ⚙️', '## :rocket: Go', '<h2>✨ New</h2>', 'Go 🚀\n---', '## 1️⃣ First', '## 🇮🇳 India'],
  good: ['## Setup 1 # * © ™', 'Text 🚀', fence('# 🚀 x'), '## The `🚀` sign', '## A → B', '## 10:30:45'],
})

rule('tell-words', {
  bad: [
    'Blazing fast.', 'BLAZINGLY fast', 'blazing-fast', 'It is seamless.', '**seamlessly**', '## Cutting-edge', 'next-generation', 'revolutionary',
    '[Supercharge](docs) it', 'effortless', 'effortlessly', 'game-changing', 'world-class', 'best-in-class', 'state-of-the-art',
  ],
  good: ['`blazing`', fence('blazing'), '[a](https://x.test/seamless)', 'https://x.test/seamless', 'supercharged trailblazing', '<!-- seamless -->'],
})
test('tell-words names the word and its line', async () => {
  const faults = await readme(page('a\nseamless and effortless'), 'tell-words')
  assert.deepEqual(faults.map((f) => f.line), [8, 8])
  assert.match(faults[0].message, /seamless/)
})

const badge = '[![a](https://img.shields.io/badge/a-b-c)](docs)'
const workflow = '![ci](https://github.com/me/tool/actions/workflows/ci.yml/badge.svg)'
rule('badges', {
  bad: [`${badge} ${badge}\n${badge} ${workflow}`, `${badge}${badge}${badge}\n![a][b]\n\n[b]: https://badgen.net/x`],
  good: [`${badge} ${badge} ${workflow}\n${IMAGE}`, `${badge}${'\n'.repeat(41)}${badge}${badge}${badge}`],
})

rule('license', { bad: ['# Tool\n\nMIT, see `LICENSE`.'], good: [LICENCE, '<a href="./LICENSE">MIT</a>', '[MIT][l]\n\n[l]: /LICENSE'] })
test('license needs the file too, under any usual name', async () => {
  assert.equal(of(await run({ LICENSE: null }), 'license').length, 1)
  assert.deepEqual(await readme('[MIT](LICENCE.md)', 'license', {}, { LICENSE: null, 'LICENCE.md': '' }), [])
})

rule('codeblock-lang', {
  bad: [fence('x', ''), '~~~\nx\n~~~', '- a\n\n  ```\n  x\n  ```', '> ```\n> x\n> ```'],
  good: [fence('x'), '~~~text\n```\nx\n```\n~~~', '````md\n```\nx\n```\n````'],
})

rule('self-absolute-link', {
  bad: ['[a](https://github.com/me/tool/blob/main/docs/x.md)', '<a href="https://github.com/Me/Tool/blob/main/x">a</a>'],
  good: ['[a](https://github.com/me/other/blob/main/x)', '[a](https://github.com/me/tool/issues)', '`https://github.com/me/tool/blob/main/x`'],
  options: { remote: 'me/tool' },
})
test('self-absolute-link reads the git remote', async () => {
  const dir = repo({ 'README.md': page('[a](https://github.com/me/tool/blob/main/x)') })
  assert.deepEqual(await checkRepo(dir, { kind: 'tool' }), [])
  git(dir, 'init', '-q')
  git(dir, 'remote', 'add', 'origin', 'https://github.com/me/tool.git')
  assert.deepEqual((await checkRepo(dir, { kind: 'tool' })).map((f) => f.rule), ['self-absolute-link'])
})

rule('stock-section', {
  bad: ['## Contributing\n\nPRs welcome!', `## Roadmap\n\n## Usage\n\n${words(20)}`, '## 🙏 Acknowledgements\n\nThanks.', '### FAQ:', '## Features\n\n- fast', `## FAQ\n\n<!-- ${words(20)} -->`],
  good: [`## FAQ\n\n### Why?\n\n${words(15)}`, `## Features\n\n- ${words(8)}\n- ${words(8)}`, '## Contributing guide\n\nx', fence('## Roadmap', 'md'), `## Contributing\n\nRun:\n\n${fence(words(14))}`],
})

test('words-max', async () => {
  for (const [kind, max] of [['app', 350], ['tool', 1200], ['config', 400]]) {
    assert.equal((await readme(words(max + 1), 'words-max', { kind })).length, 1)
    assert.deepEqual(await readme(`${words(max)}\n\n${fence(words(50))}`, 'words-max', { kind }), [])
  }
})

test('redaction lists the files the redact program names, and never what matched', async () => {
  const rules = join(root, 'rules.tsv')
  const bin = join(root, 'redact')
  writeFileSync(rules, 'hush\n')
  writeFileSync(bin, '#!/bin/bash\n[ "$1" = --check ] || exit 2\nxargs -0 grep -il -f "$2" || true\n')
  chmodSync(bin, 0o755)
  const dir = repo({ 'docs/bad.md': 'a HUSH b', 'docs/shot.txt': 'hush' })
  git(dir, 'init', '-q')
  git(dir, 'add', '.')
  assert.deepEqual(await checkRepo(dir, { kind: 'tool' }), [])
  const before = { ...process.env }
  Object.assign(process.env, { REPO_CHECK_REDACTIONS: rules, REPO_CHECK_REDACT_BIN: bin })
  try {
    const faults = await checkRepo(dir, { kind: 'tool' })
    assert.deepEqual(faults.map((f) => [f.rule, f.file]), [['redaction', 'docs/bad.md']])
    assert.doesNotMatch(JSON.stringify(faults), /hush/i)
    writeFileSync(bin, '#!/bin/bash\necho "bad pattern hush" >&2\nexit 2\n')
    await assert.rejects(checkRepo(dir, { kind: 'tool' }), (e) => /redact/.test(e.message) && !/hush/.test(e.message))
  } finally {
    Object.assign(process.env, before)
  }
})

const remote = (settings, files, kind = 'tool') =>
  run(files, { kind, remote: 'me/tool' }, { gh: async () => JSON.stringify({ data: { repository: { ...GOOD_REMOTE, ...settings } } }) })
const rules = (faults) => faults.map((f) => f.rule)

test('description, topics, social-preview and release', async () => {
  assert.deepEqual(await remote({}), [])
  assert.deepEqual(await remote({ description: 'x'.repeat(120), repositoryTopics: { totalCount: 12 } }), [])
  for (const description of [null, '', 'x'.repeat(121)]) assert.deepEqual(rules(await remote({ description })), ['description'])
  for (const totalCount of [3, 13]) assert.deepEqual(rules(await remote({ repositoryTopics: { totalCount } })), ['topics'])
  assert.deepEqual(rules(await remote({ usesCustomOpenGraphImage: false })), ['social-preview'])
  for (const nodes of [[], [{ isDraft: true }]]) {
    assert.deepEqual(rules(await remote({ releases: { nodes } })), ['release'])
    assert.deepEqual(await remote({ releases: { nodes } }, {}, 'config'), [])
  }
})

test('homepage', async () => {
  for (const link of ['[Live demo](https://x.test)', '[![Docs](docs/shot.png)](https://x.test)', '[here](https://tool.x.test)']) {
    assert.deepEqual(rules(await remote({}, { 'README.md': page(link) })), ['homepage'], link)
    assert.deepEqual(await remote({ homepageUrl: 'https://x.test' }, { 'README.md': page(link) }), [])
  }
  for (const link of ['[Next.js docs](https://nextjs.org/docs)', '[docs](docs)', '[a](https://github.com/me/tool/issues)', `${'\n'.repeat(41)}[demo](https://x.test)`]) {
    assert.deepEqual(await remote({}, { 'README.md': page(link) }), [], link)
  }
})

test('community', async () => {
  const none = { 'SECURITY.md': null, 'CONTRIBUTING.md': null }
  assert.deepEqual(rules(await remote({}, none)), ['community', 'community'])
  assert.deepEqual(await remote({}, none, 'config'), [])
  assert.deepEqual(await remote({}, { ...none, '.github/SECURITY.md': '', 'docs/contributing.md': '' }), [])
})

const svg = (text) => new Response(`<svg><style>.error{}</style><text>${text}</text></svg>`, { headers: { 'content-type': 'image/svg+xml' } })
const online = async (text, fetch) => {
  const notes = []
  const faults = await run({ 'README.md': page(text) }, { online: true }, { fetch, note: (line) => notes.push(line) })
  return { faults, notes }
}

test('link-dead-remote', async () => {
  const status = (code) => async () => new Response('', { status: code })
  for (const text of ['[a](https://x.test/a)', '<https://x.test/a>', 'see https://x.test/a.', '<a href="https://x.test/a">a</a>', '![a](https://x.test/a)']) {
    const seen = []
    assert.deepEqual((await online(text, async (url) => { seen.push(url); return new Response('') })).faults, [])
    assert.deepEqual(seen, ['https://x.test/a'])
    for (const code of [404, 500]) assert.deepEqual(rules((await online(text, status(code))).faults), ['link-dead-remote'])
  }
  assert.deepEqual(rules((await online('[a](https://x.test)', async () => { throw new Error('timeout') })).faults), ['link-dead-remote'])
  for (const code of [401, 403, 429]) {
    const { faults, notes } = await online('[a](https://x.test)', status(code))
    assert.deepEqual(faults, [])
    assert.match(notes.join('\n'), /^unverifiable: README\.md:7: .*https:\/\/x\.test/)
  }
  const never = async () => assert.fail('fetched')
  assert.deepEqual((await online(`http://localhost:3000 \`https://x.test\`\n\n${fence('curl https://x.test')}`, never)).faults, [])
})

test('badge-broken', async () => {
  for (const text of ['build: failing', 'error', 'invalid', 'repo not found', 'no status', 'build unknown']) {
    assert.deepEqual(rules((await online(workflow, async () => svg(text))).faults), ['badge-broken'], text)
  }
  assert.deepEqual((await online(workflow, async () => svg('passing'))).faults, [])
  assert.deepEqual((await online('![a](https://x.test/a.svg)', async () => svg('error'))).faults, [])
})

test('command line: ok, faults and bad usage', () => {
  const cli = (...args) => spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8' })
  const good = cli(repo(), '--kind', 'tool')
  assert.deepEqual([good.status, good.stdout], [0, 'ok\n'])

  const dir = join(root, 'bare')
  mkdirSync(dir)
  writeFileSync(join(dir, 'README.md'), '# 🚀 Tool\n\nBlazing fast.\n')
  const bad = cli(dir, '--kind', 'tool')
  assert.equal(bad.status, 1)
  for (const id of ['tell-emoji-heading', 'tell-words', 'license']) assert.match(bad.stdout, new RegExp(`^${id}: \\S+:\\d+: .+`, 'm'))

  for (const args of [[], [dir], [dir, '--kind', 'x'], [join(dir, 'none'), '--kind', 'app'], [dir, '--kind', 'app', '--remote', 'x'], [dir, '--nope']]) {
    assert.equal(cli(...args).status, 2, args.join(' '))
  }
})
