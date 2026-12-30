#!/usr/bin/env node
// Checks a repository's page against the repo standard.
// node repo-check.mjs <dir> --kind app|tool|config [--remote owner/name] [--online]
import { execFile, spawnSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, join, posix, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs, promisify } from 'node:util'

/** Most words of prose a README may have, by kind. Code blocks are not counted. */
const WORDS_MAX = { app: 350, tool: 1200, config: 400 }

const TELL_WORDS = [
  'blazing', 'blazingly', 'seamless', 'seamlessly', 'cutting-edge', 'next-generation', 'revolutionary', 'supercharge',
  'effortless', 'effortlessly', 'game-changing', 'world-class', 'best-in-class', 'state-of-the-art',
]
const STOCK = ['roadmap', 'contributing', 'acknowledgements', 'acknowledgments', 'faq', 'features']
const TIMEOUT_MS = 20_000
const PARALLEL = 8

// ---------- Markdown ----------

const LABEL = String.raw`((?:\\.|[^\[\]\\]|\[(?:\\.|[^\[\]\\])*\])*)`
const DEST = String.raw`\(\s*(<[^>\n]*>|(?:[^\s()]|\([^\s()]*\))*)(?:\s+(?:"[^"]*"|'[^']*'|\([^()]*\)))?\s*\)`
const IMAGE = new RegExp(String.raw`(?<!\\)!\[${LABEL}\]${DEST}`, 'g')
const LINK = new RegExp(String.raw`(?<![\\!])\[${LABEL}\]${DEST}`, 'g')
const REF = new RegExp(String.raw`(?<!\\)(!?)\[${LABEL}\](?:\[([^\[\]]*)\])?(?![(:])`, 'g')
const DEFINITION = /^ {0,3}\[([^\]^][^\]]*)\]:[ \t]*(<[^>\n]*>|\S+)[^\n]*$/gm
const TAG = /<\/?([a-z][a-z0-9-]*)((?:\s+[^\s=>/"']+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'>]+))?)*)\s*\/?>/gi
const BARE_URL = /https?:\/\/[^\s<>"'`|\]]+/g
const EMOJI = /(?![©®™\u2190-\u21ff])\p{Extended_Pictographic}|\p{Regional_Indicator}|\u20e3|(?<![\w:]):[a-z][a-z0-9_+-]*:(?![\w:])/u

const blank = (text) => text.replace(/[^\n]/g, ' ')
const countWords = (text) => text.split(/\s+/).filter((word) => /[\p{L}\p{N}]/u.test(word)).length
const squash = (text) => text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')
const refKey = (text) => text.trim().replace(/\s+/g, ' ').toLowerCase()
const cleanUrl = (url) => url.replace(/^<|>$/g, '').replaceAll('&amp;', '&')

function attributes(source) {
  const found = {}
  for (const [, name, value = ''] of source.matchAll(/([^\s=]+)(?:\s*=\s*("[^"]*"|'[^']*'|[^\s"'>]+))?/g)) {
    found[name.toLowerCase()] = value.replace(/^["']|["']$/g, '')
  }
  return found
}

/** Blanks code blocks, comments and front matter, keeping every offset. */
function maskBlocks(source) {
  const fences = []
  const code = []
  let fence = null
  let comment = false
  let list = false
  let previous = 'blank'
  const lines = source.split('\n')
  const matter = lines[0].trimEnd() === '---' ? lines.findIndex((line, i) => i > 0 && line.trimEnd() === '---') : -1
  const masked = lines.map((line, index) => {
    if (index <= matter) return blank(line)
    if (fence) {
      const close = /^(?:\s*>)*\s*(`{3,}|~{3,})\s*$/.exec(line)
      if (close && close[1][0] === fence[0] && close[1].length >= fence.length) fence = null
      else code[index] = line
      previous = 'code'
      return blank(line)
    }
    let rest = line
    if (comment) {
      const end = line.indexOf('-->')
      if (end < 0) return blank(line)
      comment = false
      rest = blank(line.slice(0, end + 3)) + line.slice(end + 3)
    }
    if (!rest.trim()) {
      if (previous !== 'code') previous = 'blank'
      return rest
    }
    if (/^(?: {4}|\t)/.test(rest) && !list && previous !== 'text') {
      previous = 'code'
      code[index] = rest
      return blank(rest)
    }
    const open = /^(?:\s*>)*\s*(?:(?:[-*+]|\d+[.)])\s+)?(?:(`{3,})([^`]*)|(~{3,})(.*))$/.exec(rest)
    if (open) {
      fence = open[1] ?? open[3]
      fences.push({ line: index + 1, lang: (open[2] ?? open[4]).trim() })
      return blank(rest)
    }
    for (; ;) {
      const start = rest.replace(/(`+).+?\1/g, blank).indexOf('<!--')
      if (start < 0) break
      const end = rest.indexOf('-->', start)
      comment = end < 0
      rest = rest.slice(0, start) + blank(rest.slice(start, comment ? undefined : end + 3)) + (comment ? '' : rest.slice(end + 3))
    }
    if (/^\s{0,3}(?:[-*+]|\d+[.)])\s/.test(rest)) list = true
    else if (/^\S/.test(rest)) list = false
    previous = 'text'
    return rest
  })
  return { text: masked.join('\n'), fences, code }
}

/** The heading text GitHub makes an anchor from. */
function slug(raw) {
  const text = raw
    .split(/(`+[^`]+`+)/)
    .map((part, i) =>
      i % 2
        ? part.replace(/^`+\s?|\s?`+$/g, '')
        : part
          .replace(IMAGE, '')
          .replace(LINK, '$1')
          .replace(TAG, '')
          .replace(/&[a-z]+;|&#\w+;/gi, '')
          .replace(/(?<![\p{L}\p{N}\\])_+|_+(?![\p{L}\p{N}])/gu, ''),
    )
    .join('')
  return text.toLowerCase().replace(/[^\p{L}\p{M}\p{N}\p{Pc} -]/gu, '').replaceAll(' ', '-')
}

function parse(source) {
  const text = source.replace(/\r\n?/g, '\n')
  // `prose` keeps inline code, `bare` blanks it. Both have the offsets of `text`.
  const { text: prose, fences, code } = maskBlocks(text)
  const bare = prose
    .replace(/<(pre|code)\b[^>]*>[\s\S]*?<\/\1>/gi, blank)
    .replace(/(?<![`\\])(`+)(?!`)(?:(?!\n[ \t]*\n)[\s\S])+?(?<!`)\1(?!`)/g, blank)
  const starts = [0]
  for (let at = text.indexOf('\n'); at >= 0; at = text.indexOf('\n', at + 1)) starts.push(at + 1)
  const lineAt = (offset) => {
    let low = 0
    let high = starts.length
    while (high - low > 1) {
      const middle = (low + high) >> 1
      if (starts[middle] <= offset) low = middle
      else high = middle
    }
    return low + 1
  }

  const definitions = new Map()
  const links = []
  const images = []
  const ids = []
  for (const m of bare.matchAll(DEFINITION)) {
    definitions.set(refKey(m[1]), cleanUrl(m[2]))
    links.push({ url: cleanUrl(m[2]), label: m[1], line: lineAt(m.index) })
  }
  // Inline code in a label is blanked in `bare`, so labels are cut from `prose`.
  const take = (from, pattern, use) =>
    from.replace(pattern, (...args) => {
      const groups = args.slice(0, -2)
      return use({ groups, index: args.at(-2) }) ?? args[0]
    })

  let rest = take(bare.replace(DEFINITION, blank), IMAGE, ({ groups: [all, label, url], index }) => {
    images.push({ url: cleanUrl(url), alt: prose.slice(index + 2, index + 2 + label.length), line: lineAt(index) })
    return blank(all)
  })
  rest = take(rest, REF, ({ groups: [all, bang, label, ref], index }) => {
    const url = definitions.get(refKey(ref || label))
    if (!bang || url === undefined) return undefined
    images.push({ url, alt: prose.slice(index + 2, index + 2 + label.length), line: lineAt(index), viaRef: true })
    return blank(all)
  })
  rest = take(rest, LINK, ({ groups: [all, label, url], index }) => {
    const shown = prose.slice(index + 1, index + 1 + label.length).replace(IMAGE, '$1')
    links.push({ url: cleanUrl(url), label: shown, line: lineAt(index) })
    return `[${label}]${blank(all.slice(label.length + 2))}`
  })
  const videos = []
  const htmlHeadings = []
  for (const m of rest.matchAll(TAG)) {
    const tag = m[1].toLowerCase()
    const attrs = attributes(m[2])
    const line = lineAt(m.index)
    for (const id of [attrs.id, attrs.name]) if (id) ids.push(id)
    if (tag === 'img') images.push({ url: cleanUrl(attrs.src ?? ''), alt: attrs.alt, line, html: true })
    if (tag === 'video') videos.push({ line })
    if (tag === 'a' && attrs.href) {
      const end = rest.indexOf('</a>', m.index)
      const label = end < 0 ? '' : prose.slice(m.index + m[0].length, end)
      links.push({ url: cleanUrl(attrs.href), label: withAlt(label).replace(TAG, ' '), line })
    }
    if (tag === 'source' && attrs.srcset) {
      for (const part of attrs.srcset.split(/,\s+/)) links.push({ url: cleanUrl(part.trim().split(/\s+/)[0]), label: '', line })
    }
    if (/^h[1-6]$/.test(tag) && m[0][1] !== '/') {
      const start = m.index + m[0].length
      const end = bare.toLowerCase().indexOf(`</${tag}`, start)
      if (end > 0) htmlHeadings.push({ line, level: Number(tag[1]), raw: prose.slice(start, end).trim(), bare: bare.slice(start, end) })
    }
  }
  rest = rest.replace(TAG, blank)
  rest = take(rest, BARE_URL, ({ groups: [all], index }) => {
    let url = all.replace(/[.,;:!?*_~]+$/, '')
    if (!url.includes('(')) url = url.replace(/\).*$/, '')
    links.push({ url: cleanUrl(url), label: '', line: lineAt(index) })
    return blank(all)
  })

  const lines = text.split('\n')
  const proseLines = prose.split('\n')
  const bareLines = bare.split('\n')
  const headings = htmlHeadings
  const atx = /^(?:\s*>\s?)*\s{0,3}(#{1,6})(?:[ \t]+(.*?))??(?:[ \t]+#+)?[ \t]*$/
  bareLines.forEach((line, i) => {
    const match = atx.exec(proseLines[i])
    // The space before a trailing comment stays in GitHub's anchor, so the comment is cut from the source line.
    if (match) headings.push({ line: i + 1, level: match[1].length, raw: (atx.exec(lines[i]) ?? match)[2]?.replace(/<!--.*?-->/g, '') ?? '', bare: line })
    else if (/^ {0,3}(?:=+|-+)[ \t]*$/.test(proseLines[i + 1] ?? '') && line.trim() && !/^\s*(?:[-*+>|<]|\d+[.)]\s)/.test(line)) {
      headings.push({ line: i + 1, level: proseLines[i + 1].includes('=') ? 1 : 2, raw: proseLines[i].trim(), bare: line })
    }
  })
  headings.sort((a, b) => a.line - b.line)

  // What a reader sees as text: `rest` without inline code, `visible` with it.
  let visible = ''
  for (let i = 0; i < rest.length; i++) visible += bare[i] === ' ' && prose[i] !== ' ' ? prose[i] : rest[i]
  visible = visible.replace(TAG, blank)

  const anchors = new Set(ids)
  const seen = new Map()
  for (const { raw } of headings) {
    const base = slug(raw)
    const count = seen.get(base) ?? 0
    seen.set(base, count + 1)
    anchors.add(count ? `${base}-${count}` : base)
  }
  return { text, prose, rest, visible, fences, code, headings, links, images, videos, anchors, lineAt }
}

/** HTML with each image replaced by its alt text. */
const withAlt = (html) => html.replace(IMAGE, ' $1 ').replace(TAG, (tag, name, attrs) => (/^img$/i.test(name) ? ` ${attributes(attrs).alt ?? ''} ` : tag))

// ---------- Repository ----------

const names = (dir) => (existsSync(dir) ? readdirSync(dir) : [])
const read = (file) => (existsSync(file) ? readFileSync(file, 'utf8') : '')
const isExternal = (url) => /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(url)
const isFile = (path) => statSync(path).isFile()

/** GitHub shows .github/README first, then the root's, then docs/. */
function findReadme(dir) {
  for (const folder of ['.github', '', 'docs']) {
    const name = names(join(dir, folder)).find((entry) => /^readme(?:\.(?:md|markdown))?$/i.test(entry))
    if (name) return posix.join(folder, name)
  }
  return null
}

/** Exact-case lookup: GitHub's paths are case-sensitive, this disk may not be. */
function existsExactly(dir, path) {
  let at = dir
  for (const part of path.split('/')) {
    if (!part || part === '.') continue
    if (!existsSync(at) || !statSync(at).isDirectory() || !readdirSync(at).includes(part)) return false
    at = join(at, part)
  }
  return true
}

function decode(text) {
  try {
    return decodeURIComponent(text)
  } catch {
    return text
  }
}

/** Splits a relative link into a path from the repo root and an anchor. */
function localTarget(url, from) {
  const [, path, anchor] = /^([^?#]*)(?:\?[^#]*)?(?:#(.*))?$/s.exec(url)
  const file = !path ? from : path.startsWith('/') ? posix.normalize(decode(path).slice(1) || '.') : posix.normalize(posix.join(posix.dirname(from), decode(path)))
  return { file, anchor: anchor && decode(anchor) }
}

function gitRemote(dir) {
  const { status, stdout } = spawnSync('git', ['-C', dir, 'remote', 'get-url', 'origin'], { encoding: 'utf8' })
  const url = status === 0 ? stdout.trim().replace(/\/$/, '').replace(/\.git$/, '') : ''
  return { name: url && basename(url), slug: /github\.com[:/]([^/]+\/[^/]+)$/.exec(url)?.[1] }
}

function projectNames(dir, remoteNames) {
  const found = [basename(resolve(dir)), ...remoteNames]
  const pkg = read(join(dir, 'package.json'))
  if (pkg) found.push(JSON.parse(pkg).name?.replace(/^@[^/]+\//, ''))
  found.push(/^\[(?:project|tool\.poetry)\][^[]*?^name\s*=\s*["']([^"']+)/ms.exec(read(join(dir, 'pyproject.toml')))?.[1])
  return found.filter(Boolean).map(squash).filter(Boolean)
}

function isBadge(url) {
  return /^https?:\/\/(?:(?:[\w-]+\.)*(?:shields\.io|badgen\.net|codecov\.io|coveralls\.io)\/|.*badge)|\/badge\.svg/i.test(url)
}

// ---------- Rules ----------

function checkReadme(doc, readme, dir, kind, { project, self }, add) {
  const lines = doc.text.split('\n')
  const fault = (rule, line, message) => add(rule, readme, line, message)
  const local = (url) => !isExternal(url)

  const nonBlank = lines.flatMap((line, i) => (line.trim() ? [i + 1] : []))
  const firstEnd = nonBlank[Math.min(25, nonBlank.length) - 1] ?? 1
  const h1 = doc.headings.filter((h) => h.level === 1 && h.line <= firstEnd)
  if (!h1.some((h) => project.some((name) => squash(withAlt(h.raw)).includes(name)))) {
    fault('first-screen', h1[0]?.line ?? 1, `no h1 with the project name (${[...new Set(project)].join(' or ')}) in the first 25 non-blank lines`)
  }
  if (!sentences(doc, firstEnd).some((n) => n >= 8 && n <= 35)) {
    fault('first-screen', 1, 'no sentence of 8 to 35 words in the first 25 non-blank lines')
  }

  const isPicture = (image) => !isBadge(image.url) && !/\/button(?:\.svg)?$/.test(image.url)
  const pictureBy = (max) => [...doc.images.filter(isPicture), ...doc.videos].some((image) => image.line <= max)
  if (kind === 'app' && !pictureBy(40)) fault('visual-first-screen', 1, 'no image in the first 40 lines')
  if (kind === 'tool' && !pictureBy(60) && !doc.fences.some((fence) => fence.line <= 60)) {
    fault('visual-first-screen', 1, 'no image or code block in the first 60 lines')
  }

  const licences = names(dir).filter((name) => /^(?:licen[cs]e|copying|unlicense)(?:[.-].*)?$/i.test(name))
  let licenceLinked = false
  const parsed = new Map([[readme, doc]])
  for (const { url, line } of [...doc.links, ...doc.images.filter((image) => !image.viaRef)]) {
    const blob = /^https?:\/\/(?:www\.)?github\.com\/([^/]+\/[^/]+)\/blob\/[^/]+\/([^?#]+)/i.exec(url)
    if (blob && self.includes(blob[1].toLowerCase())) {
      fault('self-absolute-link', line, `use a relative link instead of ${url}`)
      licenceLinked ||= licences.includes(blob[2])
    }
    if (!local(url) || !url) continue
    const { file, anchor } = localTarget(url, readme)
    licenceLinked ||= licences.includes(file)
    // ../../issues leaves the file tree and lands on the repo's own GitHub pages.
    if (file.startsWith('../../')) continue
    if (!existsExactly(dir, file)) {
      fault('link-dead-local', line, `${url} does not exist`)
      continue
    }
    if (!anchor || anchor.endsWith('-ov-file') || !/\.(?:md|markdown)$|^readme$/i.test(file) || !isFile(join(dir, file))) continue
    if (!parsed.has(file)) parsed.set(file, parse(read(join(dir, file))))
    const page = file === readme && /^(?:top|readme)$/.test(anchor)
    if (!page && !parsed.get(file).anchors.has(anchor)) fault('anchor-dead', line, `no heading or id for #${anchor} in ${file}`)
  }

  for (const image of doc.images) {
    if (image.html ? image.alt === undefined : !image.alt.trim()) fault('img-alt', image.line, `no alt text for ${image.url}`)
  }
  for (const heading of doc.headings) {
    if (EMOJI.test(heading.bare)) fault('tell-emoji-heading', heading.line, `emoji in the heading "${heading.raw.trim()}"`)
  }
  const tells = new RegExp(`(?<![\\p{L}\\p{N}])(?:${TELL_WORDS.join('|')})(?![\\p{L}\\p{N}])`, 'giu')
  for (const m of doc.rest.matchAll(tells)) fault('tell-words', doc.lineAt(m.index), `"${m[0]}" is filler; say what it does`)

  const badges = doc.images.filter((image) => image.line <= 40 && isBadge(image.url)).sort((a, b) => a.line - b.line)
  if (badges.length > 3) fault('badges', badges[3].line, `${badges.length} badges in the first 40 lines; at most 3`)
  if (licences.length && !licenceLinked) fault('license', 1, `never links ${licences[0]}`)
  for (const { line, lang } of doc.fences) if (!lang) fault('codeblock-lang', line, 'code block without a language')

  // Code under a heading is content too, so only an empty-looking section is a fault.
  const visible = doc.visible.split('\n')
  doc.headings.forEach((heading, i) => {
    if (!STOCK.includes(squash(heading.raw))) return
    const end = (doc.headings.slice(i + 1).find((h) => h.level <= heading.level)?.line ?? lines.length + 1) - 1
    const count = countWords([...visible.slice(heading.line, end), ...doc.code.slice(heading.line, end)].join('\n'))
    if (count < 15) fault('stock-section', heading.line, `"${heading.raw.trim()}" has ${count} words below it; write it or drop it`)
  })

  const total = countWords(doc.visible)
  if (total > WORDS_MAX[kind]) fault('words-max', 1, `${total} words of prose; at most ${WORDS_MAX[kind]} for kind ${kind}`)
}

/** Word counts of the sentences in paragraphs that start by the given line. */
function sentences(doc, lastLine) {
  const headings = new Set(doc.headings.map((h) => h.line))
  const source = doc.prose.split('\n')
  const paragraphs = []
  let open = null
  doc.visible.split('\n').forEach((line, i) => {
    const text = line.replace(/^(?:\s*>)+/, '')
    const isProse = text.trim() && !headings.has(i + 1) && !/^\s*(?:[-*+]\s|\d+[.)]\s|\||#{1,6}\s)/.test(text)
    if (isProse && open === null && i < lastLine) paragraphs.push((open = []))
    if (isProse) open?.push(text)
    if (!isProse || /<\/(?:p|div|h\d|td|summary)>|<br\s*\/?>/i.test(source[i])) open = null
  })
  return paragraphs.flatMap((paragraph) => paragraph.join(' ').split(/(?<=[.!?]["')\]*_]*)\s+(?=["'([*_]*[\p{Lu}\p{N}])/u).map(countWords))
}

function checkRedaction(dir, add) {
  const rules = process.env.REPO_CHECK_REDACTIONS ?? join(homedir(), '.config/vstack/redactions.tsv')
  const bin = process.env.REPO_CHECK_REDACT_BIN ?? join(homedir(), '.local/share/vstack-mirror/bin/redact')
  if (!existsSync(rules) || !existsSync(bin)) return
  const files = spawnSync('git', ['-C', dir, 'ls-files', '-z', '--', '*.md'], { maxBuffer: 1 << 28 })
  if (files.status !== 0 || !files.stdout.length) return
  const { status, stdout } = spawnSync(bin, ['--check', rules], { cwd: dir, input: files.stdout, encoding: 'utf8', maxBuffer: 1 << 28 })
  // Its stderr is withheld: it could quote a rule.
  if (status !== 0) throw new Error(`the redact program failed (exit ${status})`)
  for (const file of stdout.split('\n').filter(Boolean)) add('redaction', file, 1, 'holds text the local redaction rules forbid')
}

async function runGh(args) {
  try {
    return (await promisify(execFile)('gh', args, { timeout: 60_000 })).stdout
  } catch (error) {
    throw new Error(`gh failed: ${(error.stderr || error.message).trim()}`)
  }
}

const REMOTE_QUERY = `query($owner:String!,$name:String!){repository(owner:$owner,name:$name){
  description homepageUrl usesCustomOpenGraphImage repositoryTopics(first:1){totalCount} releases(first:20){nodes{isDraft}}}}`

async function checkRemote(doc, dir, { kind, remote }, project, gh, add) {
  const [owner, name] = remote.split('/')
  const answer = await gh(['api', 'graphql', '-f', `query=${REMOTE_QUERY}`, '-f', `owner=${owner}`, '-f', `name=${name}`])
  const settings = JSON.parse(answer).data.repository
  const fault = (rule, message) => add(rule, `github.com/${remote}`, 1, message)

  const description = settings.description ?? ''
  if (!description) fault('description', 'no description')
  else if (description.length > 120) fault('description', `${description.length} characters; at most 120`)
  const topics = settings.repositoryTopics.totalCount
  if (topics < 4 || topics > 12) fault('topics', `${topics} topics; use 4 to 12`)
  const site = doc?.links.find((link) => link.line <= 40 && isProjectSite(link, project))
  if (!settings.homepageUrl && site) fault('homepage', `the website field is empty although the README links ${site.url}`)
  if (!settings.usesCustomOpenGraphImage) fault('social-preview', 'no custom social preview image')
  if (kind === 'config') return
  const community = ['', '.github', 'docs'].flatMap((folder) => names(join(dir, folder))).map((entry) => entry.toLowerCase())
  for (const file of ['SECURITY.md', 'CONTRIBUTING.md']) {
    if (!community.includes(file.toLowerCase())) add('community', file, 1, 'missing (looked in the root, .github/ and docs/)')
  }
  if (!settings.releases.nodes.some((release) => !release.isDraft)) fault('release', 'no release')
}

/** A link to this project's own demo or docs, not to somebody else's docs. */
function isProjectSite({ url, label }, project) {
  const host = /^https?:\/\/([^/:?#]+)/i.exec(url)?.[1].toLowerCase()
  if (!host || /(?:^|\.)github\.com$/.test(host) || isBadge(url)) return false
  const named = /^\W*(?:(?:live|online|open|try|see|read|view|the|a|full|our)\s+)*(?:demo|docs|documentation|website|playground|homepage)\b/i
  return named.test(label) || project.some((name) => name.length > 2 && squash(host).includes(name))
}

const NOT_PUBLIC = /^https?:\/\/(?:localhost|127\.|0\.0\.0\.0|10\.|192\.168\.|\[::1\]|(?:[\w-]+\.)*example\.(?:com|org|net)\b)/i

async function checkOnline(doc, readme, request, note, add) {
  const badges = new Set(doc.images.filter((image) => isBadge(image.url)).map((image) => image.url.split('#')[0]))
  const targets = new Map()
  for (const { url, line } of [...doc.links, ...doc.images].sort((a, b) => a.line - b.line)) {
    const full = (url.startsWith('//') ? `https:${url}` : url).split('#')[0]
    if (/^https?:\/\//i.test(full) && !NOT_PUBLIC.test(full) && !targets.has(full)) targets.set(full, line)
  }
  const visit = async (url) => {
    const response = await request(url, {
      redirect: 'follow',
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { 'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36' },
    })
    if (badges.has(url)) return { status: response.status, svg: await response.text() }
    await response.body?.cancel()
    return { status: response.status }
  }
  const results = []
  const queue = [...targets.keys()].entries()
  const worker = async () => {
    // One retry: a single dropped connection is not a dead link.
    for (const [index, url] of queue) results[index] = [url, await visit(url).catch(() => visit(url)).catch(() => ({ status: 0 }))]
  }
  await Promise.all(Array.from({ length: PARALLEL }, worker))
  for (const [url, { status, svg }] of results) {
    const line = targets.get(url)
    if ([401, 403, 429].includes(status)) note(`unverifiable: ${readme}:${line}: ${url} answered ${status}`)
    else if (!status || status >= 400) add('link-dead-remote', readme, line, `${url} ${status ? `answered ${status}` : 'did not answer'}`)
    else if (svg) {
      const shown = svg.replace(/<style[\s\S]*?<\/style>/gi, '').replace(/<[^>]+>/g, ' ')
      const word = /\b(?:failing|error|invalid|not found|no status|unknown)\b/i.exec(shown)?.[0]
      if (word) add('badge-broken', readme, line, `the badge ${url} says "${word}"`)
    }
  }
}

/**
 * Returns the faults as { rule, file, line, message }. Faults about something
 * that has no line (a missing file, a GitHub setting) carry line 1.
 * `deps`: gh(args) returns stdout, fetch, note(line) gets the links nobody could verify.
 */
export async function checkRepo(dir, { kind, remote, online }, { gh = runGh, fetch: request = fetch, note = () => { } } = {}) {
  const faults = []
  const add = (rule, file, line, message) => faults.push({ rule, file, line, message })
  const origin = gitRemote(dir)
  const self = [remote, origin.slug].filter(Boolean).map((name) => name.toLowerCase())
  const project = projectNames(dir, [remote?.split('/')[1], origin.name])

  const readme = findReadme(dir)
  const doc = readme && parse(read(join(dir, readme)))
  if (doc) checkReadme(doc, readme, dir, kind, { project, self }, add)
  else add('readme-missing', 'README.md', 1, 'no README')
  if (!names(dir).some((name) => /^(?:licen[cs]e|copying|unlicense)(?:[.-].*)?$/i.test(name))) add('license', 'LICENSE', 1, 'no LICENSE file')
  checkRedaction(dir, add)
  if (remote) await checkRemote(doc, dir, { kind, remote }, project, gh, add)
  if (online && doc) await checkOnline(doc, readme, request, note, add)
  return faults
}

async function main() {
  const usage = 'usage: node repo-check.mjs <dir> --kind app|tool|config [--remote owner/name] [--online]'
  let args
  try {
    args = parseArgs({ allowPositionals: true, options: { kind: { type: 'string' }, remote: { type: 'string' }, online: { type: 'boolean' } } })
  } catch (error) {
    console.error(`${error.message}\n${usage}`)
    return 2
  }
  const { positionals: [dir, ...extra], values } = args
  if (!dir || extra.length || !Object.hasOwn(WORDS_MAX, values.kind ?? '') || (values.remote && !/^[\w.-]+\/[\w.-]+$/.test(values.remote))) {
    console.error(usage)
    return 2
  }
  if (!existsSync(dir) || !statSync(dir).isDirectory()) {
    console.error(`${dir} is not a folder`)
    return 2
  }
  try {
    const faults = await checkRepo(dir, values, { note: console.log })
    for (const { rule, file, line, message } of faults) console.log(`${rule}: ${file}:${line}: ${message}`)
    if (!faults.length) console.log('ok')
    return faults.length ? 1 : 0
  } catch (error) {
    console.error(`repo-check: ${error.message}`)
    return 2
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = await main()
