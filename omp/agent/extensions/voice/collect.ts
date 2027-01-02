// The writing samples a refresh learns from: omp prompts (history and the
// typing log), the owner's site posts, and GitHub comments he wrote himself.
import { Database } from "bun:sqlite";
import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import {
	githubText,
	isDraftFile,
	looksSecret,
	ownGithubComment,
	ownPrompt,
	ownTyping,
	stripMarkup,
	type TypingRecord,
} from "./lib";

export type Source = "prompts" | "site" | "github";
export type Item = { source: Source; id: string; at: number; text: string; label: string };
export type Config = { name: string; site_dirs?: string[]; github_login?: string; github_until?: string };
export type Collected = { items: Item[]; dropped: Record<Source, number>; warnings: string[]; typing: TypingRecord[] };

const TEMP_CWD = /^(?:\/private)?\/(?:tmp|var\/folders)\//;
const GITHUB_PAGES = 5;
const GITHUB_QUERY =
	"query($login:String!,$cursor:String){user(login:$login){issueComments(first:100,after:$cursor,orderBy:{field:UPDATED_AT,direction:DESC}){pageInfo{hasNextPage endCursor} nodes{body createdAt lastEditedAt editor{login} url repository{isPrivate owner{login}}}}}}";

export async function collect(cfg: Config, opts: { gh: string; historyDb: string; voiceDir: string }): Promise<Collected> {
	const out: Collected = { items: [], dropped: { prompts: 0, site: 0, github: 0 }, warnings: [], typing: [] };
	prompts(opts, out);
	for (const dir of cfg.site_dirs ?? []) site(dir.replace(/^~(?=\/|$)/, os.homedir()), out);
	if (cfg.github_login && cfg.github_until) await github(opts.gh, cfg.github_login, cfg.github_until, out);
	return out;
}

function readTyping(file: string, out: Collected): TypingRecord[] {
	if (!fs.existsSync(file)) return [];
	let bad = 0;
	const records: TypingRecord[] = [];
	for (const line of fs.readFileSync(file, "utf8").split("\n")) {
		if (!line.trim()) continue;
		try {
			const r = JSON.parse(line);
			if (typeof r?.text !== "string" || typeof r.at !== "number") throw new Error("not a record");
			records.push({ at: r.at, text: r.text, typed: +r.typed || 0, pasted: +r.pasted || 0, erased: +r.erased || 0, activeMs: +r.activeMs || 0 });
		} catch {
			bad++;
		}
	}
	if (bad) out.warnings.push(`typing.jsonl: ${bad} unreadable lines`);
	return records;
}

function prompts(opts: { historyDb: string; voiceDir: string }, out: Collected): void {
	const typing = readTyping(path.join(opts.voiceDir, "typing.jsonl"), out);
	out.typing = typing;
	// The typing log knows whether a prompt was typed, so its verdict wins over history's.
	const logged = new Set(typing.map(r => r.text.trim()));
	const byText = new Map<string, number>();
	const keep = (text: string, at: number) => byText.set(text, Math.max(at, byText.get(text) ?? 0));

	if (fs.existsSync(opts.historyDb)) {
		const db = new Database(opts.historyDb, { readonly: true });
		try {
			const rows = db.query<{ prompt: string; created_at: number; cwd: string | null }, []>("SELECT prompt, created_at, cwd FROM history").all();
			for (const row of rows) {
				const text = row.prompt.trim();
				if (logged.has(text)) continue;
				// Sessions in a temp dir are scripted test runs, not his writing.
				if (ownPrompt(text) && !TEMP_CWD.test(row.cwd ?? "")) keep(text, row.created_at * 1000);
				else out.dropped.prompts++;
			}
		} finally {
			db.close();
		}
	} else {
		out.warnings.push("omp history not found");
	}
	for (const r of typing) {
		if (ownTyping(r)) keep(r.text.trim(), r.at);
		else out.dropped.prompts++;
	}
	for (const [text, at] of byText) {
		out.items.push({ source: "prompts", id: `prompts:${createHash("sha1").update(text).digest("hex")}`, at, text, label: "omp" });
	}
}

function site(dir: string, out: Collected): void {
	if (!fs.existsSync(dir)) {
		out.warnings.push(`site dir not found: ${dir}`);
		return;
	}
	for (const name of fs.readdirSync(dir).sort()) {
		if (!/\.(md|mdoc)$/.test(name)) continue;
		const file = path.join(dir, name);
		const stat = fs.statSync(file);
		if (!stat.isFile()) continue;
		const raw = fs.readFileSync(file, "utf8");
		const text = isDraftFile(raw) ? "" : stripMarkup(raw);
		if (text.split(/\s+/).filter(Boolean).length < 3 || looksSecret(text)) {
			out.dropped.site++;
			continue;
		}
		out.items.push({ source: "site", id: `site:${file}`, at: stat.mtimeMs, text, label: name });
	}
}

type CommentNode = {
	body: string;
	createdAt: string;
	lastEditedAt: string | null;
	editor: { login: string } | null;
	url: string;
	repository: { isPrivate: boolean; owner: { login: string } };
};

async function github(gh: string, login: string, until: string, out: Collected): Promise<void> {
	let cursor: string | undefined;
	const nodes: CommentNode[] = [];
	try {
		for (let page = 0; page < GITHUB_PAGES; page++) {
			const args = [gh, "api", "graphql", "-f", `query=${GITHUB_QUERY}`, "-f", `login=${login}`];
			if (cursor) args.push("-f", `cursor=${cursor}`);
			const proc = Bun.spawn(args, { stdin: "ignore", stdout: "pipe", stderr: "pipe" });
			const [stdout, stderr, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]);
			if (code !== 0) throw new Error(stderr.trim().split("\n")[0] || `gh exited ${code}`);
			const comments = JSON.parse(stdout)?.data?.user?.issueComments;
			if (!comments) throw new Error("unexpected answer from the GitHub API");
			nodes.push(...comments.nodes);
			if (!comments.pageInfo?.hasNextPage) break;
			cursor = comments.pageInfo.endCursor;
		}
	} catch (error) {
		out.warnings.push(`github skipped: ${error instanceof Error ? error.message : String(error)}`);
		return;
	}
	for (const n of nodes) {
		const comment = { body: n.body, createdAt: n.createdAt, lastEditedAt: n.lastEditedAt, owner: n.repository.owner.login };
		// The profile may quote these, so no private repository; and a maintainer can edit his comment.
		const editedByOther = n.lastEditedAt && n.editor?.login.toLowerCase() !== login.toLowerCase();
		if (n.repository.isPrivate || editedByOther || !ownGithubComment(comment, login, until)) {
			out.dropped.github++;
			continue;
		}
		out.items.push({ source: "github", id: `github:${n.url}`, at: Date.parse(n.createdAt), text: githubText(n.body), label: n.url });
	}
}
