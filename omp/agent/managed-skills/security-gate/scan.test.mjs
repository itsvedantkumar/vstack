import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { scan } from './scan.mjs'

const CLI = fileURLToPath(new URL('./scan.mjs', import.meta.url))
const root = mkdtempSync(join(tmpdir(), 'scan-test-'))
after(() => rmSync(root, { recursive: true, force: true }))

let count = 0
/** A committed repo with one JS file, plus a PATH that holds only the stubs and the system tools. */
function setup(stubs = {}, files = { 'index.js': 'x' }) {
  const base = join(root, String(count++))
  const [repo, bin, out] = ['repo', 'bin', 'out'].map((name) => join(base, name))
  for (const dir of [repo, bin]) mkdirSync(dir, { recursive: true })
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(repo, name)), { recursive: true })
    writeFileSync(join(repo, name), text)
  }
  const git = (...args) => execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@t', ...args])
  git('init', '-q')
  git('add', '-A')
  git('commit', '-qm', 'x')
  for (const [name, body] of Object.entries(stubs)) {
    writeFileSync(join(bin, name), `#!/bin/sh\n${body}\n`)
    chmodSync(join(bin, name), 0o755)
  }
  const env = { ...process.env, PATH: `${bin}:/usr/bin:/bin` }
  return { repo, out, env }
}
const run = async (stubs, options, files) => {
  const { repo, out, env } = setup(stubs, files)
  return { out, results: await scan(repo, { out, env, print: () => { }, ...options }) }
}
const cli = ({ repo, out, env }, ...args) =>
  spawnSync(process.execPath, [CLI, repo, '--out', out, ...args], { env, encoding: 'utf8' })

/** Shell that writes `text` to the file given after `flag`. */
const writes = (flag, text) =>
  `for arg; do [ "$last" = '${flag}' ] && file=$arg; case $arg in ${flag}=*) file=\${arg#*=};; esac; last=$arg; done\n` +
  `[ -z "$file" ] || printf '%s' '${text}' > "$file"`
const sarif = (rules, results) =>
  JSON.stringify({ runs: [{ tool: { driver: { rules: [] }, extensions: [{ rules: Array(rules).fill({ id: 'r' }) }] }, results: Array(results).fill({}) }] })

test('a missing tool is reported and the command fails', () => {
  const at = setup()
  const { status, stdout } = cli(at, '--only', 'codeql-js')
  assert.equal(status, 1)
  assert.match(stdout, /^missing\s+codeql-js/)
  assert.equal(JSON.parse(readFileSync(join(at.out, 'scan.json'), 'utf8')).checks[0].status, 'missing')
})

test('a tool that exits 0 but writes an empty report is broken', async () => {
  const { results } = await run({ codeql: writes('--output', '') }, { only: ['codeql-js'] })
  assert.equal(results[0].status, 'broken')
})

test('a secret scanner that misses the planted key is broken', async () => {
  const { results } = await run({ betterleaks: writes('-o', '{"findings":[]}') }, { only: ['secrets-history'] })
  assert.equal(results[0].status, 'broken')
  assert.match(results[0].note, /planted/)
})

test('CodeQL without rules is broken', async () => {
  const { results } = await run({ codeql: writes('--output', sarif(0, 0)) }, { only: ['codeql-js'] })
  assert.equal(results[0].status, 'broken')
  assert.match(results[0].note, /0 rules/)
})

test('hits are counted and the command passes', () => {
  const at = setup({ codeql: writes('--output', sarif(5, 2)), betterleaks: `${writes('-o', '{"findings":[{},{},{}]}')}\nexit 1` })
  const { status, stdout } = cli(at, '--only', 'codeql-js,secrets-history')
  assert.equal(status, 0, stdout)
  const { checks } = JSON.parse(readFileSync(join(at.out, 'scan.json'), 'utf8'))
  assert.deepEqual(checks.map(({ id, status, hits }) => [id, status, hits]), [['secrets-history', 'ok', 3], ['codeql-js', 'ok', 2]])
})

test('checks without their input are skipped, which does not fail', () => {
  const at = setup({}, { 'README.md': 'x' })
  const { status, stdout } = cli(at, '--only', 'headers,tls,ports,templates,hsts,web-passive,subdomains,skills,github,codeql-js,codeql-actions')
  assert.equal(status, 0, stdout)
  assert.equal(stdout.trim().split('\n').filter((line) => line.startsWith('skipped')).length, 11)
})

test('a check that passes its time limit is broken and its process is gone', async () => {
  const { results, out } = await run({ codeql: '(sleep 2; touch "$PWD/late") &\nwait' }, { only: ['codeql-js'], limitMs: 200 })
  assert.equal(results[0].status, 'broken')
  assert.match(results[0].note, /time limit/)
  await new Promise((done) => setTimeout(done, 2300))
  assert.equal(existsSync(join(out, 'late')), false)
})

test('a live secret is counted and its value is stored nowhere', async () => {
  const hit = JSON.stringify({ DetectorName: 'AWS', Verified: true, Raw: 'VALUE-1', RawV2: 'VALUE-1b', Redacted: 'VALUE-1c', SourceMetadata: { Data: { Git: { file: 'a.env', commit: 'c1' } } } })
  const done = JSON.stringify({ msg: 'finished scanning', chunks: 4 })
  const { results, out } = await run({ trufflehog: `echo '${hit}'\necho '${done}' >&2` }, { only: ['secrets-live'] })
  assert.deepEqual([results[0].status, results[0].hits], ['ok', 1])
  const stored = readdirSync(out).map((name) => readFileSync(join(out, name), 'utf8')).join('\n')
  assert.match(stored, /a\.env/)
  assert.doesNotMatch(stored, /VALUE-1/)
})

test('a live-secret scan that read nothing is broken', async () => {
  const { results } = await run({ trufflehog: `echo '{"msg":"finished scanning","chunks":0}' >&2` }, { only: ['secrets-live'] })
  assert.equal(results[0].status, 'broken')
})

test('GitHub: a 404 is a setting that is off, any other failure is broken', async () => {
  const gh = (alerts) => `case "$*" in
    'auth token') echo t;;
    *vulnerability-alerts*) ${alerts};;
    *private-vulnerability-reporting*) echo '{"enabled":true}';;
    *protection*) echo '{}';;
    *rules/branches*) echo '[]';;
    *) echo '{"default_branch":"main","security_and_analysis":{"secret_scanning":{"status":"enabled"},"secret_scanning_push_protection":{"status":"disabled"},"dependabot_security_updates":{"status":"enabled"}}}';;
  esac`
  const scorecard = `echo '{"score":7.5,"checks":[]}'`
  const options = { only: ['github'], github: 'o/r' }
  const off = await run({ gh: gh(`echo 'gh: Not Found (HTTP 404)' >&2; exit 1`), scorecard }, options)
  assert.deepEqual([off.results[0].status, off.results[0].hits], ['ok', 2])
  assert.match(off.results[0].note, /dependabot alerts/)
  assert.match(off.results[0].note, /push protection/)
  const failed = await run({ gh: gh(`echo 'gh: Bad gateway (HTTP 502)' >&2; exit 1`), scorecard }, options)
  assert.equal(failed.results[0].status, 'broken')
})

test('subdomain and preload checks run for apex hosts only', async () => {
  const stubs = { subfinder: 'echo a.example.org', httpx: 'cat' }
  const { results } = await run(stubs, { only: ['subdomains'], hosts: ['example.org', 'www.example.org'] })
  assert.deepEqual(results.map(({ target, status, hits }) => [target, status, hits]), [['example.org', 'ok', 2]], 'the site itself and its one subdomain')
})

test('nuclei that gave up on the host is broken, though it exits 0', async () => {
  const loaded = `echo '[INF] Templates loaded for current scan: 9' >&2`
  const options = { only: ['templates'], hosts: ['a.example.org'] }
  const good = await run({ nuclei: loaded }, options)
  assert.deepEqual([good.results[0].status, good.results[0].hits], ['ok', 0])
  const quit = await run({ nuclei: `${loaded}\necho '[INF] Skipped a.example.org:443 from target list as found unresponsive 30 times' >&2` }, options)
  assert.equal(quit.results[0].status, 'broken')
})

test('bad arguments are refused before anything runs', () => {
  const at = setup()
  for (const args of [['--only', 'nope'], ['--host', '-oX'], ['--host', 'a.org/x'], ['--github', 'x']]) {
    assert.equal(cli(at, ...args).status, 2, args.join(' '))
  }
})
