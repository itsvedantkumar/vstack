// Shows the account-wide Claude weekly quota in the status line, the same
// number in every omp session: "weekly 26% · Fri 7:30 PM" (the reset time,
// as on claude.ai).
//
// The built-in `usage` segment picks whichever 7-day window its reports list
// first (shared or Fable-only) from each session's own cache, so tabs disagree.
// Here every session reads one shared file holding the shared `anthropic:7d`
// window; one tab at a time refreshes it every 3 minutes from `omp usage`
// (cache invalidated first). Interactive sessions only.
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import type { ExtensionAPI } from "@oh-my-pi/pi-coding-agent";

const WINDOW_ID = "anthropic:7d";
const SHARED = path.join(os.homedir(), ".omp", "agent", "cache", "weekly-quota.json");
// Anthropic rate-limits the usage endpoint per IP; one fetch per 3 minutes
// across all tabs keeps the number current without tripping it.
const MAX_AGE_MS = 3 * 60_000;
const CLAIM = `${SHARED}.claim`;
const POLL_MS = 15_000;

interface Snapshot {
	fetchedAt: number;
	usedFraction: number;
	resetsAt?: number;
}

interface Limit {
	id?: string;
	window?: { resetsAt?: number };
	amount?: { usedFraction?: number };
}

function findWindow(node: unknown): Limit | undefined {
	if (!node || typeof node !== "object") return undefined;
	if ((node as Limit).id === WINDOW_ID && (node as Limit).amount) return node as Limit;
	for (const value of Object.values(node)) {
		const hit = findWindow(value);
		if (hit) return hit;
	}
	return undefined;
}

function format(snap: Snapshot): string {
	const percent = Math.round(snap.usedFraction * 100);
	if (!snap.resetsAt) return `weekly ${percent}%`;
	// The API's reset timestamp jitters by a few hundred ms; round so every tab agrees.
	const when = new Date(Math.round(snap.resetsAt / 60_000) * 60_000).toLocaleString("en-US", {
		weekday: "short",
		hour: "numeric",
		minute: "2-digit",
	});
	return `weekly ${percent}% · ${when}`;
}

async function omp(args: string[]): Promise<string | undefined> {
	const proc = Bun.spawn(["omp", ...args], { stdout: "pipe", stderr: "ignore" });
	const text = await new Response(proc.stdout).text();
	return (await proc.exited) === 0 ? text : undefined;
}

async function readShared(): Promise<Snapshot | undefined> {
	try {
		return JSON.parse(await fs.readFile(SHARED, "utf8")) as Snapshot;
	} catch {
		return undefined;
	}
}

// One tab refreshes at a time: creating the claim directory is atomic, and a
// claim left behind by a crashed tab expires after MAX_AGE_MS.
async function claim(): Promise<boolean> {
	await fs.mkdir(path.dirname(SHARED), { recursive: true });
	try {
		await fs.mkdir(CLAIM);
		return true;
	} catch {
		const stat = await fs.stat(CLAIM).catch(() => undefined);
		if (stat && Date.now() - stat.mtimeMs > MAX_AGE_MS) await fs.rm(CLAIM, { recursive: true, force: true });
		return false;
	}
}

async function fetchFresh(): Promise<Snapshot | undefined> {
	await omp(["usage", "invalidate", "--provider", "anthropic"]);
	const text = await omp(["usage", "--json"]);
	const limit = text ? findWindow(JSON.parse(text)) : undefined;
	if (limit?.amount?.usedFraction === undefined) return undefined;
	const snap: Snapshot = { fetchedAt: Date.now(), usedFraction: limit.amount.usedFraction, resetsAt: limit.window?.resetsAt };
	const tmp = `${SHARED}.${process.pid}`;
	await fs.writeFile(tmp, JSON.stringify(snap));
	await fs.rename(tmp, SHARED); // atomic: readers never see a partial file
	return snap;
}

export default function weeklyQuota(pi: ExtensionAPI) {
	pi.on("session_start", (_event, ctx) => {
		if (!ctx.hasUI) return;
		const tick = async () => {
			let snap = await readShared();
			if ((!snap || Date.now() - snap.fetchedAt > MAX_AGE_MS) && (await claim())) {
				// Release the claim only on success: a failed fetch (offline, 429)
				// keeps it, so no tab retries until it expires after MAX_AGE_MS.
				const fresh = await fetchFresh().catch(() => undefined);
				if (fresh) {
					snap = fresh;
					await fs.rm(CLAIM, { recursive: true, force: true });
				}
			}
			if (snap) ctx.ui.setStatus("weekly-quota", format(snap));
		};
		ctx.setTimeout(tick, 0);
		ctx.setInterval(tick, POLL_MS);
	});
}
