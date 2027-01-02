#!/usr/bin/env node
// Checks a repository's page against the repo standard.
// node repo-check.mjs <dir> --kind app|tool|config [--remote owner/name] [--online]
import { execFile, spawnSync } from 'node:child_process'
import dns from 'node:dns'
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs'
import http from 'node:http'
import https from 'node:https'
import { BlockList, isIP } from 'node:net'
import { homedir } from 'node:os'
import { basename, join, posix, resolve } from 'node:path'
import { Readable } from 'node:stream'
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
const REDIRECTS_MAX = 20
const FILE_MAX = 2 << 20
const BADGE_MAX = 256 << 10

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

const LIST_MARKER = /^(\s*)([-*+]|\d+[.)])(\s+)/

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

/** The column after white space that starts at the given column; tabs stop at every fourth. */
function columnAfter(space, column = 0) {
  for (const char of space) column += char === '\t' ? 4 - (column % 4) : 1
  return column
}

/** Blanks code blocks, comments and front matter, keeping every offset. */
function maskBlocks(source) {
  const fences = []
  const code = []
  let fence = null
  let comment = false
  // Content columns of the open list items, outermost first.
  const items = []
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
    const indent = columnAfter(/^\s*/.exec(rest)[0])
    // A paragraph's next line may be indented less than its list item and still belong to it.
    if (previous !== 'text' || !indent || LIST_MARKER.test(rest)) while (indent < items.at(-1)) items.pop()
    if (indent - (items.at(-1) ?? 0) >= 4 && previous !== 'text') {
      previous = 'code'
      code[index] = rest
      return blank(rest)
    }
    // One line can open several items: "- - a".
    let tail = rest
    let column = 0
    for (let marker; (marker = LIST_MARKER.exec(tail)); tail = tail.slice(marker[0].length)) {
      const start = columnAfter(marker[1], column)
      if (start - (items.at(-1) ?? 0) >= 4) break
      const end = start + marker[2].length
      column = columnAfter(marker[3], end)
      // Wider space than that is code inside the item, which starts one column after the marker.
      if (column - end > 4) column = end + 1
      items.push(column)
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
  const atx = /^(?:(?:\s*>)+\s?)?\s{0,3}(#{1,6})(?:[ \t]+(.*?))??(?:[ \t]+#+)?[ \t]*$/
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
/** The text of a file, or '' when there is none. A link to a device would never end. */
function read(file) {
  const stat = statSync(file, { throwIfNoEntry: false })
  if (!stat) return ''
  if (!stat.isFile() || stat.size > FILE_MAX) throw new Error(`${basename(file)} is not a regular file of at most ${FILE_MAX >> 20} MB`)
  return readFileSync(file, 'utf8')
}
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

/** The files git tracks or has staged under `dir`, or null when `dir` is not in a git checkout. */
function trackedFiles(dir, ...options) {
  const { error, status, stdout, stderr } = spawnSync('git', ['-C', dir, 'ls-files', '-z', ...options], {
    encoding: 'utf8', maxBuffer: 1 << 28, env: { ...process.env, LC_ALL: 'C' },
  })
  if (error?.code === 'ENOENT' || /not a git repository \(or any/.test(stderr)) return null
  if (error || status !== 0) throw new Error(`git ls-files failed: ${error?.message ?? stderr.trim()}`)
  return stdout.split('\0').filter(Boolean)
}

/** Tells whether a path is on GitHub: tracked, or a folder that holds a tracked file. Without git, every path is. */
function trackedLookup(files) {
  if (!files) return () => true
  const paths = new Set(['.'])
  for (const file of files) {
    for (let path = file; !paths.has(path); path = posix.dirname(path)) paths.add(path)
  }
  return (path) => paths.has(path.replace(/\/$/, ''))
}

const licenceFiles = (dir) => names(dir).filter((name) => /^(?:licen[cs]e|copying|unlicense)(?:[.-].*)?$/i.test(name))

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

function checkReadme(doc, readme, dir, kind, { project, self, inGit }, add) {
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

  const licences = licenceFiles(dir).filter(inGit)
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
    if (file !== readme && !inGit(file)) {
      fault('link-dead-local', line, `${url} is on this disk but not in git`)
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

function checkRedaction(dir, readme, add) {
  const rules = process.env.REPO_CHECK_REDACTIONS ?? join(homedir(), '.config/vstack/redactions.tsv')
  const bin = process.env.REPO_CHECK_REDACT_BIN ?? join(homedir(), '.local/share/vstack-mirror/bin/redact')
  if (!existsSync(rules) || !existsSync(bin)) return
  // Files not yet added count too: the check runs before the first push.
  const files = trackedFiles(dir, '--cached', '--others', '--exclude-standard') ?? []
  if (readme && !files.includes(readme)) add('redaction', readme, 1, 'not checked: git does not list it (no git repository here, or the file is ignored)')
  const input = files.filter((file) => file.endsWith('.md') || file === readme).map((file) => `${file}\0`).join('')
  if (!input) return
  const { status, stdout } = spawnSync(bin, ['--check', rules], { cwd: dir, input, encoding: 'utf8', maxBuffer: 1 << 28 })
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
  isPrivate description homepageUrl usesCustomOpenGraphImage repositoryTopics(first:1){totalCount} releases(first:20){nodes{isDraft}}}}`

/** Checks the GitHub settings; returns whether the repository is private. */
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
  if (kind === 'config') return settings.isPrivate
  const community = ['', '.github', 'docs'].flatMap((folder) => names(join(dir, folder))).map((entry) => entry.toLowerCase())
  for (const file of ['SECURITY.md', 'CONTRIBUTING.md']) {
    if (!community.includes(file.toLowerCase())) add('community', file, 1, 'missing (looked in the root, .github/ and docs/)')
  }
  if (!settings.releases.nodes.some((release) => !release.isDraft)) fault('release', 'no release')
  return settings.isPrivate
}

/** A link to this project's own demo or docs, not to somebody else's docs. */
function isProjectSite({ url, label }, project) {
  const host = /^https?:\/\/([^/:?#]+)/i.exec(url)?.[1].toLowerCase()
  if (!host || /(?:^|\.)github\.com$/.test(host) || isBadge(url)) return false
  const named = /^\W*(?:(?:live|online|open|try|see|read|view|the|a|full|our)\s+)*(?:demo|docs|documentation|website|playground|homepage)\b/i
  return named.test(label) || project.some((name) => name.length > 2 && squash(host).includes(name))
}

const NOT_PUBLIC = /^https?:\/\/(?:[\w-]+\.)*(?:localhost|example\.(?:com|org|net))\b/i

// Loopback, private, shared, link-local and multicast ranges. IPv4 rules also match IPv4-mapped IPv6.
const INTERNAL = new BlockList()
for (const range of ['0.0.0.0/8', '10.0.0.0/8', '100.64.0.0/10', '127.0.0.0/8', '169.254.0.0/16', '172.16.0.0/12', '192.168.0.0/16', '224.0.0.0/3']) {
  const [address, bits] = range.split('/')
  INTERNAL.addSubnet(address, Number(bits), 'ipv4')
}
for (const [address, bits] of [['::', 96], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8]]) INTERNAL.addSubnet(address, bits, 'ipv6')
const isInternalAddress = (address) => INTERNAL.check(address, isIP(address) === 6 ? 'ipv6' : 'ipv4')

function isInternal(url) {
  // URL writes every form of an IPv4 address as four decimal numbers.
  const host = URL.parse(url)?.hostname.replace(/^\[|\]$/g, '') ?? ''
  return NOT_PUBLIC.test(url) || (isIP(host) > 0 && isInternalAddress(host))
}

/** dns.lookup that refuses a name with an internal address, so the address checked is the one connected to. */
function publicLookup(host, options, done) {
  dns.lookup(host, { ...options, all: true }, (error, found) => {
    if (error) return done(error)
    if (found.some(({ address }) => isInternalAddress(address))) return done(Object.assign(new Error(`${host} has an internal address`), { internal: true }))
    if (options.all) return done(null, found)
    done(null, found[0].address, found[0].family)
  })
}

/** One GET without following redirects. Node's fetch has no way to check the address it connects to. */
function getPublic(url, { headers, signal }) {
  return new Promise((done, fail) => {
    const { get } = url.startsWith('https:') ? https : http
    get(url, { headers: { accept: '*/*', 'accept-language': '*', ...headers }, signal, lookup: publicLookup }, (response) => {
      const { location } = response.headers
      done({ status: response.statusCode, headers: new Headers(location ? { location } : {}), body: Readable.toWeb(response) })
    }).on('error', fail)
  })
}

/** `privateRepo`: the checked repository's owner/name when it is private; GitHub answers 404 for it to strangers. */
async function checkOnline(doc, readme, privateRepo, request, note, add) {
  const isHidden = (url) => {
    const slug = /^https?:\/\/(?:www\.)?github\.com\/([^/]+\/[^/?]+)/i.exec(url)?.[1]
    return Boolean(slug && privateRepo) && slug.replace(/\.git$/i, '').toLowerCase() === privateRepo.toLowerCase()
  }
  const badges = new Set(doc.images.filter((image) => isBadge(image.url)).map((image) => image.url.split('#')[0]))
  const targets = new Map()
  for (const { url, line } of [...doc.links, ...doc.images].sort((a, b) => a.line - b.line)) {
    const full = (url.startsWith('//') ? `https:${url}` : url).split('#')[0]
    if (/^https?:\/\//i.test(full) && !isInternal(full) && !targets.has(full)) targets.set(full, line)
  }
  const visit = async (url) => {
    const options = {
      redirect: 'manual',
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { 'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36' },
    }
    let at = new URL(url).href
    for (let hop = 0; hop <= REDIRECTS_MAX; hop++) {
      if (isInternal(at)) return { refused: 'leads to an internal address' }
      let response
      try {
        response = await request(at, options)
      } catch (error) {
        if (error.internal) return { refused: 'leads to an internal address' }
        throw error
      }
      const { status, body } = response
      const location = [301, 302, 303, 307, 308].includes(status) && response.headers.get('location')
      if (location) {
        await body?.cancel()
        // Header text arrives as Latin-1, whatever the server wrote.
        at = new URL(Buffer.from(location, 'latin1').toString(), at).href
        if (!/^https?:/.test(at)) throw new Error('redirect to another protocol')
        continue
      }
      if (!badges.has(url)) {
        await body?.cancel()
        return { status }
      }
      const chunks = []
      let size = 0
      for await (const chunk of body ?? []) {
        size += chunk.length
        if (size > BADGE_MAX) return { refused: `sent a badge of more than ${BADGE_MAX >> 10} KB` }
        chunks.push(chunk)
      }
      return { status, svg: Buffer.concat(chunks).toString() }
    }
    throw new Error('too many redirects')
  }
  const results = []
  const queue = [...targets.keys()].entries()
  const worker = async () => {
    // One retry: a single dropped connection is not a dead link.
    for (const [index, url] of queue) results[index] = [url, await visit(url).catch(() => visit(url)).catch(() => ({ status: 0 }))]
  }
  await Promise.all(Array.from({ length: PARALLEL }, worker))
  for (const [url, { status, svg, refused }] of results) {
    const line = targets.get(url)
    if (refused) note(`unverifiable: ${readme}:${line}: ${url} ${refused}`)
    else if ([401, 403, 429].includes(status)) note(`unverifiable: ${readme}:${line}: ${url} answered ${status}`)
    else if (status === 404 && isHidden(url)) note(`unverifiable: ${readme}:${line}: ${url} answered 404 because the repository is private, or the page is missing`)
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
 * `deps`: gh(args) returns stdout, fetch gets one URL and follows no redirect, note(line) gets the links nobody could verify.
 */
export async function checkRepo(dir, { kind, remote, online }, { gh = runGh, fetch: request = getPublic, note = () => { } } = {}) {
  const faults = []
  const add = (rule, file, line, message) => faults.push({ rule, file, line, message })
  const origin = gitRemote(dir)
  const self = [remote, origin.slug].filter(Boolean).map((name) => name.toLowerCase())
  const project = projectNames(dir, [remote?.split('/')[1], origin.name])

  const tracked = trackedFiles(dir)
  const inGit = trackedLookup(tracked)

  const readme = findReadme(dir)
  const doc = readme && parse(read(join(dir, readme)))
  if (doc) checkReadme(doc, readme, dir, kind, { project, self, inGit }, add)
  else add('readme-missing', 'README.md', 1, 'no README')
  const licences = licenceFiles(dir)
  if (!licences.some(inGit)) add('license', licences[0] ?? 'LICENSE', 1, licences.length ? `${licences[0]} is on this disk but not in git` : 'no LICENSE file')
  checkRedaction(dir, readme, add)
  const isPrivate = remote && (await checkRemote(doc, dir, { kind, remote }, project, gh, add))
  if (online && doc) await checkOnline(doc, readme, isPrivate ? remote : null, request, note, add)
  return faults
}

/** The checked repository's text must not steer the terminal or start a line of its own. */
const printable = (text) => text.replace(/[\p{Cc}\u2028-\u202e\u2066-\u2069]/gu, (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`)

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
    const faults = await checkRepo(dir, values, { note: (line) => console.log(printable(line)) })
    for (const { rule, file, line, message } of faults) console.log(printable(`${rule}: ${file}:${line}: ${message}`))
    if (!faults.length) console.log('ok')
    return faults.length ? 1 : 0
  } catch (error) {
    console.error(`repo-check: ${printable(error.message)}`)
    return 2
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = await main()
