#!/usr/bin/env node
// Runs every scanner of a security audit and records which ones really ran.
// node scan.mjs <repoDir> --out <dir> [--host <h>]... [--github <owner/name>] [--skills <dir>] [--only <id,id>]
//
// It only reads: no check here attacks a site. A secret's value is never printed or stored.
import { spawn } from 'node:child_process'
import { accessSync, constants, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

const MINUTE = 60_000
const LIMIT_MS = 20 * MINUTE
/** For CodeQL, and for the checks that go slowly to spare a live site. */
const SLOW_LIMIT_MS = 60 * MINUTE
/** The nuclei templates that can match these sites; all 9000 at 5 requests a second would take hours. */
const TEMPLATE_TAGS = 'exposure,exposures,misconfig,misconfiguration,config,files,takeover,nextjs,react,nodejs,node.js,vercel,cloudflare,cors,redirect,token,debug,generic'
const PARALLEL = 4
const ZAP_IMAGE = 'ghcr.io/zaproxy/zaproxy:2.17.1'

class Missing extends Error { }

/** The first executable of that name on PATH. A mise shim comes last: it can point at a version that is not installed. */
function which(tool, env) {
  const found = (env.PATH ?? '').split(delimiter).filter(Boolean).map((dir) => join(dir, tool)).filter((path) => {
    try {
      accessSync(path, constants.X_OK)
      return statSync(path).isFile()
    } catch {
      return false
    }
  })
  return found.find((path) => !path.includes('/mise/shims/')) ?? found[0]
}

/** Runs one tool in its own process group, so that the time limit also ends its children. */
function execute(tool, args, { cwd, env, input = '', limitMs, ok = [0] }) {
  const path = which(tool, env)
  if (!path) throw new Missing(`${tool} is not installed`)
  return new Promise((done, fail) => {
    const child = spawn(path, args, { cwd, env, detached: true })
    let stdout = ''
    let stderr = ''
    let late = false
    const timer = setTimeout(() => {
      late = true
      process.kill(-child.pid, 'SIGKILL')
    }, limitMs)
    child.stdout.setEncoding('utf8').on('data', (text) => (stdout += text))
    child.stderr.setEncoding('utf8').on('data', (text) => (stderr += text))
    child.on('error', fail)
    child.on('close', (code) => {
      clearTimeout(timer)
      if (late) fail(new Error(`${tool} passed its time limit of ${Math.round(limitMs / 1000)} s`))
      // Only the error stream is quoted: standard output can hold a finding.
      else if (ok !== 'any' && !ok.includes(code)) fail(Object.assign(new Error(`${tool} exited ${code}: ${stderr.trim().slice(-300)}`), { stderr }))
      else done({ stdout, stderr })
    })
    // A tool that ends without reading its input closes the pipe.
    child.stdin.on('error', () => { })
    child.stdin.end(input)
  })
}

function parseJson(text, what) {
  try {
    return JSON.parse(text)
  } catch {
    throw new Error(`${what} is not JSON`)
  }
}
const readJson = (file) => {
  if (!existsSync(file)) throw new Error(`no report at ${file}`)
  return parseJson(readFileSync(file, 'utf8'), file)
}
const parseLines = (text, what) => text.split('\n').filter((line) => line.trim()).map((line) => parseJson(line, `a line of ${what}`))

/** Two labels, so example.co.uk counts as a subdomain; nobody here owns one. */
const isApex = (host) => host.split('.').length === 2

// ---------- Checks ----------
// Each takes the context and one target, and returns { hits, note? } or throws.

function leaks(file) {
  const { findings } = readJson(file)
  if (!Array.isArray(findings)) throw new Error('the betterleaks report has no list of findings')
  return findings.length
}

async function secretsHistory({ repo, out, run }) {
  const args = (file) => ['git', '--redact', '--no-allow-signatures', '--no-banner', '-o', file, '.']
  const options = { ok: [0, 1] }
  const canary = mkdtempSync(join(tmpdir(), 'scan-canary-'))
  try {
    // Built at run time, so that no scanner finds a key in this file.
    writeFileSync(join(canary, 'config.env'), `AWS_ACCESS_KEY_ID=${'AKIA'}${'Z7QW3NLP5XKD2VRT'}\nGITHUB_TOKEN=${'ghp_'}${'x9Kq2LmP7vRt4WzN8bYc3HjF6sDg1QaE5uXo'}\n`)
    const git = (...rest) => run('git', ['-c', 'user.name=scan', '-c', 'user.email=scan@localhost', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...rest], { cwd: canary })
    await git('init', '-q')
    await git('add', '-A')
    await git('commit', '-qm', 'canary')
    const planted = join(canary, 'planted.json')
    await run('betterleaks', args(planted), { ...options, cwd: canary })
    if (!leaks(planted)) throw new Error('did not find the planted key, so a clean result would mean nothing')
  } finally {
    rmSync(canary, { recursive: true, force: true })
  }
  const file = join(out, 'secrets-history.json')
  rmSync(file, { force: true })
  await run('betterleaks', args(file), { ...options, cwd: repo })
  return { hits: leaks(file) }
}

async function secretsLive({ repo, out, run }) {
  // The scanner clones what it is given, and a clone takes branches only.
  // This copy makes a branch of every remote ref, so remote branches and pull requests are read too.
  const copy = mkdtempSync(join(tmpdir(), 'scan-refs-'))
  let result
  try {
    await run('git', ['init', '-q', copy])
    await run('git', ['-C', copy, 'fetch', '-q', repo, '+HEAD:refs/heads/scan-head', '+refs/heads/*:refs/heads/local/*', '+refs/remotes/*:refs/heads/remote/*', '+refs/tags/*:refs/tags/*'])
    await run('git', ['-C', copy, 'symbolic-ref', 'HEAD', 'refs/heads/scan-head'])
    // It refuses a repository without an index.
    await run('git', ['-C', copy, 'read-tree', 'HEAD'])
    result = await run('trufflehog', ['git', `file://${copy}`, '--only-verified', '--json', '--no-update'])
  } finally {
    rmSync(copy, { recursive: true, force: true })
  }
  const found = parseLines(result.stdout, 'the trufflehog output').filter((line) => line.DetectorName)
  const chunks = result.stderr.split('\n').flatMap((line) => {
    try {
      return JSON.parse(line).chunks ?? []
    } catch {
      return []
    }
  }).at(-1)
  if (!chunks) throw new Error('trufflehog read nothing')
  // Raw, RawV2 and Redacted can each hold the value.
  const safe = found.map(({ DetectorName, Verified, SourceMetadata }) => ({ DetectorName, Verified, SourceMetadata }))
  writeFileSync(join(out, 'secrets-live.json'), JSON.stringify(safe, null, 2))
  return { hits: safe.length }
}

const codeql = (language, suite) => async ({ repo, out, run, slowLimitMs }) => {
  const id = `codeql-${language === 'javascript' ? 'js' : language}`
  const database = join(out, `${id}-db`)
  const file = join(out, `${id}.sarif`)
  const limit = { limitMs: slowLimitMs }
  rmSync(file, { force: true })
  try {
    await run('codeql', ['database', 'create', database, `--language=${language}`, `--source-root=${repo}`, '--overwrite'], limit)
    await run('codeql', ['database', 'analyze', database, suite, '--download', '--format=sarif-latest', `--output=${file}`], limit)
  } finally {
    rmSync(database, { recursive: true, force: true })
  }
  const runs = readJson(file).runs ?? []
  const rules = runs.flatMap(({ tool }) => [tool.driver, ...(tool.extensions ?? [])]).flatMap((part) => part.rules ?? []).length
  if (!rules) throw new Error('the report lists 0 rules')
  return { hits: runs.flatMap((one) => one.results ?? []).length, note: `${rules} rules` }
}

async function skillFiles({ out, run }, dir) {
  const file = join(out, `skills-${dir.replace(/^\/+/, '').replace(/[^\w.-]+/g, '_').slice(-80)}.json`)
  rmSync(file, { force: true })
  // It exits 1 when a skill scores as risky.
  await run('skillspector', ['scan', dir, '--recursive', '--no-llm', '--format', 'json', '--output', file], { ok: [0, 1] })
  const report = readJson(file)
  const parts = report.skills ?? report.results ?? [report]
  if (!parts.length) throw new Error('no skill was read')
  const failed = parts.filter((part) => part.execution_successful === false)
  if (failed.length) throw new Error(`could not read ${failed.map((part) => part.name).join(', ')}`)
  return { hits: parts.flatMap((part) => part.issues ?? part.findings ?? []).length, note: `${parts.length} skills` }
}

async function headers({ out, run }, host) {
  const { stdout } = await run('curl', ['-sS', '--max-time', '120', '-X', 'POST', `https://observatory-api.mdn.mozilla.net/api/v2/scan?host=${host}`])
  const answer = parseJson(stdout, 'the Observatory answer')
  writeFileSync(join(out, `headers-${host}.json`), JSON.stringify(answer, null, 2))
  if (answer.error || !answer.tests_quantity) throw new Error(`Observatory: ${answer.message ?? answer.error ?? 'ran no test'}`)
  return { hits: answer.tests_failed, note: `grade ${answer.grade}` }
}

async function tls({ out, run, slowLimitMs }, host) {
  const file = join(out, `tls-${host}.json`)
  rmSync(file, { force: true })
  // Its exit status counts the faults.
  await run('testssl.sh', ['--quiet', '--color', '0', '--warnings', 'off', '--jsonfile-pretty', file, host], { ok: 'any', limitMs: slowLimitMs })
  const tests = (readJson(file).scanResult ?? []).flatMap((result) => Object.values(result).filter(Array.isArray).flat())
  if (tests.length < 20) throw new Error(`testssl made only ${tests.length} tests`)
  return { hits: tests.filter(({ severity }) => ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'].includes(severity)).length, note: `${tests.length} tests` }
}

async function ports({ out, run }, host) {
  const { stdout } = await run('nmap', ['-Pn', '-sT', '--top-ports', '1000', '-T3', '-oG', '-', host])
  writeFileSync(join(out, `ports-${host}.txt`), stdout)
  if (!/^Host: .*Ports: /m.test(stdout)) throw new Error('nmap scanned no host')
  const open = [...stdout.matchAll(/(\d+)\/open\//g)].map(([, port]) => port)
  return { hits: open.length, note: `open: ${open.join(' ') || 'none'}` }
}

async function templates({ out, run, slowLimitMs }, host) {
  const file = join(out, `templates-${host}.jsonl`)
  rmSync(file, { force: true })
  const { stderr } = await run('nuclei', ['-u', `https://${host}`, '-severity', 'low,medium,high,critical', '-tags', TEMPLATE_TAGS, '-rl', '5', '-c', '5', '-duc', '-nc', '-jsonl', '-o', file], { limitMs: slowLimitMs })
  const loaded = Number(/Templates loaded for current scan: (\d+)/.exec(stderr)?.[1] ?? 0)
  if (!loaded) throw new Error('nuclei loaded no template')
  if (/Skipped \S+ from target list/.test(stderr)) throw new Error('nuclei gave up on the host, which stopped answering')
  // It writes no file when nothing matched.
  return { hits: existsSync(file) ? parseLines(readFileSync(file, 'utf8'), file).length : 0, note: `${loaded} templates` }
}

async function hsts({ out, run }, host) {
  const { stdout } = await run('curl', ['-sS', '--max-time', '60', `https://hstspreload.org/api/v2/status?domain=${host}`])
  const { status } = parseJson(stdout, 'the preload answer')
  if (!status) throw new Error('the preload answer has no status')
  writeFileSync(join(out, `hsts-${host}.json`), stdout)
  return { hits: status === 'preloaded' ? 0 : 1, note: status }
}

async function webPassive({ out, run }, host) {
  const name = `zap-${host}.json`
  const container = `scan-zap-${host}-${process.pid}`
  rmSync(join(out, name), { force: true })
  try {
    // 1 and 2 mean that it found something.
    await run('docker', ['run', '--rm', '--name', container, '-v', `${out}:/zap/wrk`, ZAP_IMAGE, 'zap-baseline.py', '-t', `https://${host}`, '-m', '2', '-J', name], { ok: [0, 1, 2] })
  } catch (error) {
    // Ending the client leaves the container running.
    if (!(error instanceof Missing)) await run('docker', ['rm', '-f', container], { ok: 'any', limitMs: MINUTE }).catch(() => { })
    throw error
  }
  const sites = readJson(join(out, name)).site ?? []
  if (!sites.length) throw new Error('ZAP reached no page')
  return { hits: sites.flatMap((site) => site.alerts ?? []).filter((alert) => Number(alert.riskcode) > 0).length }
}

async function subdomains({ out, run }, host) {
  const { stdout: names } = await run('subfinder', ['-d', host, '-silent', '-duc'])
  const { stdout } = await run('httpx', ['-silent', '-sc', '-title', '-nc', '-duc'], { input: `${host}\n${names}` })
  writeFileSync(join(out, `subdomains-${host}.txt`), stdout)
  const live = stdout.split('\n').filter((line) => line.trim()).length
  if (!live) throw new Error('not even the site itself answered')
  return { hits: live, note: 'sites that answer' }
}

async function github({ out, run, env }, slug) {
  /** The answer, or null when GitHub says 404, which is how it says "off". */
  const api = async (path) => {
    try {
      const { stdout } = await run('gh', ['api', path])
      return stdout.trim() ? parseJson(stdout, `the answer for ${path}`) : {}
    } catch (error) {
      if (/HTTP 404/.test(error.stderr ?? '')) return null
      throw error
    }
  }
  const token = (await run('gh', ['auth', 'token'])).stdout.trim()
  const repository = await api(`repos/${slug}`)
  if (!repository) throw new Error(`${slug} does not exist or is not readable`)
  const security = repository.security_and_analysis ?? {}
  const branch = encodeURIComponent(repository.default_branch)
  const on = (feature) => security[feature]?.status === 'enabled'
  const rules = await api(`repos/${slug}/rules/branches/${branch}`)
  const settings = {
    'secret scanning': on('secret_scanning'),
    'push protection': on('secret_scanning_push_protection'),
    'dependabot alerts': (await api(`repos/${slug}/vulnerability-alerts`)) !== null,
    'dependabot security fixes': on('dependabot_security_updates'),
    'private vulnerability reporting': (await api(`repos/${slug}/private-vulnerability-reporting`))?.enabled === true,
    'branch protection': (await api(`repos/${slug}/branches/${branch}/protection`)) !== null || Boolean(rules?.length),
  }
  const { stdout } = await run('scorecard', [`--repo=github.com/${slug}`, '--format=json'], { env: { ...env, GITHUB_AUTH_TOKEN: token } })
  const scorecard = parseJson(stdout, 'the scorecard output')
  writeFileSync(join(out, 'github.json'), JSON.stringify({ settings, rules, scorecard }, null, 2))
  const off = Object.keys(settings).filter((name) => !settings[name])
  return { hits: off.length, note: `scorecard ${scorecard.score}; off: ${off.join(', ') || 'none'}` }
}

/** Every check: what it needs, and what it runs on. No target means that its input was not given. */
const CHECKS = [
  { id: 'secrets-history', run: secretsHistory, targets: () => [''] },
  { id: 'secrets-live', run: secretsLive, targets: () => [''] },
  { id: 'codeql-js', run: codeql('javascript', 'codeql/javascript-queries:codeql-suites/javascript-security-extended.qls'), needs: 'no tracked JavaScript or TypeScript', targets: ({ files }) => (files.some((file) => /\.[cm]?[jt]sx?$/.test(file)) ? [''] : []) },
  { id: 'codeql-actions', run: codeql('actions', 'codeql/actions-queries:codeql-suites/actions-security-extended.qls'), needs: 'no workflows', targets: ({ files }) => (files.some((file) => file.startsWith('.github/workflows/')) ? [''] : []) },
  { id: 'skills', run: skillFiles, needs: 'no --skills', targets: ({ skills }) => skills },
  { id: 'github', run: github, needs: 'no --github', targets: ({ slug }) => (slug ? [slug] : []) },
  { id: 'headers', run: headers, needs: 'no --host', targets: ({ hosts }) => hosts },
  { id: 'hsts', run: hsts, needs: 'no apex --host', targets: ({ hosts }) => hosts.filter(isApex) },
  { id: 'subdomains', run: subdomains, needs: 'no apex --host', targets: ({ hosts }) => hosts.filter(isApex) },
  { id: 'tls', run: tls, needs: 'no --host', targets: ({ hosts }) => hosts },
  { id: 'ports', run: ports, needs: 'no --host', targets: ({ hosts }) => hosts },
  { id: 'web-passive', run: webPassive, needs: 'no --host', targets: ({ hosts }) => hosts },
  { id: 'templates', run: templates, needs: 'no --host', targets: ({ hosts }) => hosts },
]

/** Runs the checks and returns { id, target, status, hits, note } for each, also written to <out>/scan.json. */
export async function scan(repoDir, { out: outDir, hosts = [], github: slug, skills = [], only, env = process.env, limitMs, print = console.log }) {
  const repo = resolve(repoDir)
  mkdirSync(outDir, { recursive: true, mode: 0o700 })
  // Docker mounts this folder, and needs its real path.
  const out = realpathSync(outDir)
  const run = (tool, args, options) => execute(tool, args, { cwd: out, env, limitMs: limitMs ?? LIMIT_MS, ...options })
  // Not a check, so not under the limit of one.
  const git = async (...args) => (await run('git', ['-C', repo, ...args], { limitMs: LIMIT_MS })).stdout
  const files = (await git('ls-files', '-z')).split('\0')
  const context = { repo, out, env, run, slug, hosts, skills: skills.map((dir) => resolve(dir)), files, slowLimitMs: limitMs ?? SLOW_LIMIT_MS }

  const results = []
  const queues = new Map()
  for (const { id, run: check, needs, targets } of CHECKS) {
    if (only && !only.includes(id)) continue
    const found = targets(context)
    if (!found.length) results.push({ id, target: '', status: 'skipped', note: needs })
    for (const target of found) {
      const result = { id, target }
      results.push(result)
      // One host gets one check at a time, to stay gentle; so does this machine.
      const lane = hosts.includes(target) ? target : 'local'
      queues.set(lane, [...(queues.get(lane) ?? []), { result, check }])
    }
  }
  const show = ({ id, target, status, hits, note }) =>
    print(`${status.padEnd(8)}${[id, target].filter(Boolean).join(' ')}${hits === undefined ? '' : `: ${hits} hits`}${note ? ` (${note})` : ''}`)
  results.filter((result) => result.status).forEach(show)

  const lanes = [...queues.values()].values()
  const worker = async () => {
    for (const lane of lanes) {
      for (const { result, check } of lane) {
        const started = Date.now()
        try {
          Object.assign(result, { status: 'ok' }, await check(context, result.target))
        } catch (error) {
          Object.assign(result, { status: error instanceof Missing ? 'missing' : 'broken', note: error.message })
        }
        result.seconds = Math.round((Date.now() - started) / 1000)
        show(result)
      }
    }
  }
  await Promise.all(Array.from({ length: PARALLEL }, worker))
  const commit = (await git('rev-parse', 'HEAD')).trim()
  writeFileSync(join(out, 'scan.json'), JSON.stringify({ repo, commit, finished: new Date().toISOString(), checks: results }, null, 2))
  return results
}

async function main() {
  const usage = `usage: node scan.mjs <repoDir> --out <dir> [--host <h>]... [--github <owner/name>] [--skills <dir>]... [--only <id,id>]\nchecks: ${CHECKS.map(({ id }) => id).join(' ')}`
  const refuse = (message) => {
    console.error(message ? `${message}\n${usage}` : usage)
    return 2
  }
  let args
  try {
    args = parseArgs({
      allowPositionals: true,
      options: {
        out: { type: 'string' }, host: { type: 'string', multiple: true }, github: { type: 'string' },
        skills: { type: 'string', multiple: true }, only: { type: 'string' },
      },
    })
  } catch (error) {
    return refuse(error.message)
  }
  const { positionals: [repo, ...extra], values: { out, host: hosts = [], github: slug, skills = [], only } } = args
  if (!repo || extra.length || !out) return refuse()
  for (const dir of [repo, ...skills]) if (!existsSync(dir) || !statSync(dir).isDirectory()) return refuse(`${dir} is not a folder`)
  const badHost = hosts.find((host) => !/^[a-z\d](?:[a-z\d-]*[a-z\d])?(?:\.[a-z\d](?:[a-z\d-]*[a-z\d])?)+$/.test(host))
  if (badHost) return refuse(`${badHost} is not a host name`)
  if (slug && !/^\w[\w.-]*\/[\w.-]+$/.test(slug)) return refuse(`${slug} is not owner/name`)
  const ids = only?.split(',')
  const unknown = ids?.find((id) => !CHECKS.some((check) => check.id === id))
  if (unknown) return refuse(`no check named ${unknown}`)
  const results = await scan(repo, { out, hosts, github: slug, skills, only: ids })
  return results.some(({ status }) => status === 'broken' || status === 'missing') ? 1 : 0
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = await main()
