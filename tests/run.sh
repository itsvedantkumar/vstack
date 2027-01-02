#!/usr/bin/env bash
# End-to-end tests for bin/sync and bin/install against a fixture ~/.omp.
# Never touches the real ~/.omp: HOME and all targets point into a temp dir.
# Checks are eval'd strings, so single-quoted expansions are intentional.
# shellcheck disable=SC2016,SC2034
set -euo pipefail

src=$(cd "$(dirname "$0")/.." && pwd)
t=$(mktemp -d)
trap 'rm -rf "$t"' EXIT
fails=0
pass() { printf 'ok   %s\n' "$1"; }
fail() {
	printf 'FAIL %s\n' "$1"
	fails=$((fails + 1))
}
check() { if eval "$2"; then pass "$1"; else fail "$1"; fi; }

# set -e ends the suite at the first unguarded failure. Say where and show the
# newest log, instead of exiting with no output.
on_abort() {
	local newest
	# ls, not -nt: bash 3.2 compares whole seconds. The names are ours.
	# shellcheck disable=SC2012
	newest=$(ls -t "$t"/*.log 2>/dev/null | head -n 1) || true
	printf 'ABORTED at line %s: %s\n' "$1" "$2"
	if [[ -n $newest ]]; then cat "$newest"; fi
}
trap 'on_abort "$LINENO" "$BASH_COMMAND"' ERR

# With the developer's own redaction rules on this machine, no hand-written
# file (everything outside omp/) may match one. bin/sync guards omp/ itself.
own_rules=$HOME/.config/vstack/redactions.tsv
if [[ -f $own_rules ]]; then
	check "tracked files outside omp/ match no local redaction rule" 'hits=$(cd "$src" && git ls-files -z -- . ":(exclude)omp" | bin/redact --check "$own_rules") && [[ -z $hits ]]'
fi

# The page: README.md names every mirrored playbook, and no link from the page
# or docs/ to a file in this repository is dead.
unnamed=""
for s in "$src"/omp/agent/skills/*/SKILL.md "$src"/omp/agent/managed-skills/*/SKILL.md; do
	grep -qF "(${s#"$src"/})" "$src/README.md" || unnamed+=" ${s#"$src"/}"
done
check "README names every mirrored playbook" '[[ -z $unnamed ]]'
dead=""
for f in "$src"/README.md "$src"/docs/*.md; do
	while IFS= read -r link; do
		[[ -e $(dirname "$f")/${link%%#*} ]] || dead+=" ${f#"$src"/}:$link"
	done < <(grep -oE '\]\([^)[:space:]]+\)|(src|href)="[^"]+"' "$f" | sed -E 's/^\]\(//; s/\)$//; s/^(src|href)="//; s/"$//' | grep -vE '^([a-z][a-z0-9+.-]*:|#)')
done
check "no dead local link on the page or in docs/" '[[ -z $dead ]]'

export HOME=$t/home
export TMPDIR=$t/tmp
mkdir -p "$HOME" "$TMPDIR"
git config --global user.name test
git config --global user.email test@example.com
git config --global init.defaultBranch main

# Stub brew and mise: they report a fixed inventory and record every other call.
mkdir -p "$t/bin" "$HOME/.config/mise"
cat >"$t/bin/brew" <<EOF
#!/usr/bin/env bash
case "\$1 \$2" in
"leaves --installed-on-request") printf 'gitleaks\n' ;;
"bundle dump")
	printf '%s\n' 'tap "acme/tap"' '# Audit git repos for secrets' 'brew "gitleaks"' '# A library' 'brew "libfoo"' 'brew "shellcheck"' 'cask "zed"' 'npm "mystery-pkg"' 'go "cmd/go"'
	# Like real brew, go installs are only found with mise's GOBIN set.
	if [[ -n \${GOBIN:-} ]]; then echo 'go "golang.org/x/vuln/cmd/govulncheck"'; fi
	;;
*) echo "brew \$*" >>"$t/tool-calls" ;;
esac
EOF
cat >"$t/bin/mise" <<EOF
#!/usr/bin/env bash
if [[ \$1 == exec ]]; then shift 2; GOBIN=/mise/go/bin exec "\$@"; fi
echo "mise \$*" >>"$t/tool-calls"
EOF
cat >"$t/bin/osascript" <<EOF
#!/usr/bin/env bash
echo "osascript \$*" >>"$t/notify-calls"
EOF
cat >"$t/bin/bun" <<EOF
#!/usr/bin/env bash
echo "\$PWD: bun \$*" >>"$t/bun-calls"
EOF
chmod +x "$t/bin/brew" "$t/bin/mise" "$t/bin/osascript" "$t/bin/bun"
export PATH=$t/bin:$PATH
printf '[tools]\ngo = "latest"\n"npm:@openai/codex" = "latest"\nmystery = "1"\n\n[settings]\ngo_set_gobin = false\n' >"$HOME/.config/mise/config.toml"

# --- fixture dotfiles and ~/.local/bin ----------------------------------------
mkdir -p "$HOME/.local/bin" "$HOME/.config/git"
printf 'export PATH="%s/.local/bin:$PATH"\n[ -f ~/.zshrc.local ] && source ~/.zshrc.local\n' "$HOME" >"$HOME/.zshrc"
printf '[include]\n\tpath = ~/.gitconfig.local\n' >"$HOME/.gitconfig"
gh_cfg="$HOME/Library/Application Support/com.mitchellh.ghostty"
mkdir -p "$gh_cfg" && echo 'theme = dark' >"$gh_cfg/config.ghostty"
echo '*.log' >"$HOME/.config/git/ignore"
echo 'export PROJECT_ID=private-project' >"$HOME/.zshrc.local"
printf '[user]\n\temail = me@private.dev\n' >"$HOME/.gitconfig.local"
printf '#!/usr/bin/env bash\necho wt\n' >"$HOME/.local/bin/wt"
chmod +x "$HOME/.local/bin/wt"
printf '\xcf\xfa\xed\xfe binary' >"$HOME/.local/bin/tool"
ln -s "$HOME/.local/bin/wt" "$HOME/.local/bin/link"
# What `occ install` writes: generated per machine, never mirrored.
printf '#!/bin/sh\n# omp-control-center launcher\nexec bun "%s/app/src/main.ts" "$@"\n' "$HOME" >"$HOME/.local/bin/occ"
chmod +x "$HOME/.local/bin/occ"

# --- fixture ~/.omp ---------------------------------------------------------
o=$HOME/.omp
a=$o/agent
mkdir -p "$a/rules" "$a/extensions" "$a/sessions/-x" "$a/skills/cloudflare-security-audit" \
	"$a/managed-skills/security-gate" "$a/managed-skills/project-tab" "$a/managed-skills/omp-config-guardrails" \
	"$a/managed-skills/new-skill" "$a/handoffs" "$o/plugins" "$HOME/Projects/misc/scratch/.omp" "$HOME/Projects/misc/scratch/work"
echo "# guidelines" >"$a/AGENTS.md"
echo "Welcome to my Moon Base." >>"$a/AGENTS.md"
# Local redaction rules: one rewrite, one bare pattern; CRLF and trailing
# whitespace must not change either.
mkdir -p "$HOME/.config/vstack"
printf '# rules\r\n\r\nmy moon base\tmy setup\r\nzebra-codename \t\r\n' >"$HOME/.config/vstack/redactions.tsv"
echo "- rule" >"$a/RULES.md"
echo "advisors: []" >"$a/WATCHDOG.yml"
printf 'bash:\n  patterns:\n    - match: rm -rf %s*\n      approval: deny\n' "$HOME" >"$a/config.yml"
echo "rule" >"$a/rules/r.md"
echo "export default () => {}" >"$a/extensions/e.ts"
echo "// omp-control-center extension" >"$a/extensions/control-center.ts"
printf '#!/bin/sh\n' >"$a/skills/cloudflare-security-audit/run.sh"
chmod +x "$a/skills/cloudflare-security-audit/run.sh"
echo "skill" >"$a/skills/cloudflare-security-audit/SKILL.md"
echo "x" >"$a/skills/cloudflare-security-audit/notes.bak-1"
# Its upstream test file holds made-up home paths.
mkdir -p "$a/skills/cloudflare-security-audit/deps"
echo 'location: "/Users/x/local"' >"$a/skills/cloudflare-security-audit/deps/scan-deps.test.cjs"
echo "scan" >"$a/skills/cloudflare-security-audit/deps/scan-deps.cjs"
# A reserved domain (RFC 2606) is never a real address, so it must not stop the sync.
printf '%s\n' "git config user.email fixture@example.invalid" "Write to t@example.com." "git@github.com:a/b.git" "pkg@1.2.3" \
	>"$a/skills/cloudflare-security-audit/fixture.sh"
for s in security-gate project-tab omp-config-guardrails new-skill; do
	printf -- '---\nname: %s\nx-omp-provenance:\n  generator: manage_skill\n  sessions:\n    - 0000-session\n---\n\nbody\n' "$s" \
		>"$a/managed-skills/$s/SKILL.md"
done
# Impeccable: installed by bin/install, so never mirrored.
mkdir -p "$a/skills/impeccable/scripts"
printf -- '---\nname: impeccable\nversion: 9.9.9\n---\n' >"$a/skills/impeccable/SKILL.md"
echo '{"secret":"do-not-mirror"}' >"$a/sessions/-x/s.jsonl"
echo "db" >"$a/agent.db"
echo "private brief" >"$a/handoffs/brief.md"
mkdir -p "$a/sounds" && echo "audio" >"$a/sounds/attention.m4a"
# voice: its code is mirrored; its data (~/.omp/voice, a sibling of agent/) never is.
mkdir -p "$a/extensions/voice" "$o/voice"
echo "export default () => {}" >"$a/extensions/voice/index.ts"
echo "voice-private-sentinel" >"$o/voice/profile.md"
echo "voice-private-sentinel" >"$o/voice/typing.jsonl"
printf '#!/usr/bin/env bash\nexec true\n' >"$HOME/.local/bin/voice" && chmod +x "$HOME/.local/bin/voice"
echo "# misc" >"$HOME/Projects/misc/README.md"
echo "# misc/scratch" >"$HOME/Projects/misc/scratch/.omp/AGENTS.md"
echo "scratch output" >"$HOME/Projects/misc/scratch/work/notes.txt"
echo "# cloned repo readme" >"$HOME/Projects/misc/scratch/work/README.md"
mkdir -p "$HOME/Projects/misc/scratch/work/.omp" && echo "nested" >"$HOME/Projects/misc/scratch/work/.omp/AGENTS.md"
cat >"$a/mcp.json" <<'EOF'
{"mcpServers":{
 "github":{"type":"http","url":"https://api.githubcopilot.com/mcp/","headers":{"Authorization":"!printf 'Bearer %s' literal-abc123"}},
 "acme":{"type":"stdio","command":"acme-mcp","env":{"ACME_KEY":"literal-value-123","REGION":"${REGION}"},"auth":{"type":"oauth","credentialId":"c1"}},
 "vercel":{"type":"http","url":"https://mcp.vercel.com","oauth":{"scope":"openid","clientSecret":"s3"}}
}}
EOF
cat >"$o/marketplaces.json" <<'EOF'
{"version":1,"marketplaces":[{"name":"tob","sourceType":"github","sourceUri":"trailofbits/skills"},{"name":"cdmx","sourceType":"github","sourceUri":"cdmx-in/security-review"}]}
EOF
cat >"$o/plugins/installed_plugins.json" <<'EOF'
{"version":2,"plugins":{"fp-check@tob":[{"scope":"user","version":"1.0.5"}],"security-audit@cdmx":[{"scope":"user","version":"1.3.0"}]}}
EOF
echo '{"dependencies":{"omp-model-profile":"0.2.4"}}' >"$o/plugins/package.json"

# --- repo copy with a bare remote ------------------------------------------
r=$t/repo
git init -q --bare "$t/remote.git"
git clone -q "$t/remote.git" "$r" 2>/dev/null
cp -R "$src/bin" "$src/tools" "$r/"
git -C "$r" add -A
git -C "$r" commit -qm init
git -C "$r" push -q origin main

# --- sync -------------------------------------------------------------------
"$r/bin/sync" --dry-run >"$t/sync0.log" 2>&1
check "dry run reports changes" 'grep -q "would change" "$t/sync0.log"'
check "dry run writes nothing" '[[ ! -e $r/omp ]]'

"$r/bin/sync" >"$t/sync.log" 2>&1 || { cat "$t/sync.log"; fail "sync runs"; }
m=$r/omp/agent
check "home path redacted to __HOME__" 'grep -q "rm -rf __HOME__\*" "$m/config.yml" && ! grep -rq "$HOME" "$r/omp"'
check "skill provenance stripped" '! grep -rq "x-omp-provenance\|0000-session" "$r/omp" && grep -q "^name: security-gate" "$m/managed-skills/security-gate/SKILL.md"'
check "allowlist only" '[[ ! -e $m/sessions && ! -e $m/agent.db && ! -e $m/handoffs && ! -e $m/sounds && -f $m/managed-skills/new-skill/SKILL.md ]]'
check "a redaction rule rewrites the mirror, not the source" 'grep -qx "Welcome to my setup\." "$m/AGENTS.md" && ! grep -rqi "moon base" "$r/omp" && grep -q "my Moon Base" "$a/AGENTS.md"'
h=$r/omp/home
check "dotfiles mirrored with home path redacted" 'grep -q "__HOME__/.local/bin" "$h/.zshrc" && [[ -f $h/.gitconfig && -f $h/.config/git/ignore ]]'
check "Ghostty config in a path with spaces mirrored" 'grep -q "theme = dark" "$h/Library/Application Support/com.mitchellh.ghostty/config.ghostty"'
check "personal .local files never mirrored" '[[ ! -e $h/.zshrc.local && ! -e $h/.gitconfig.local ]] && ! grep -rq "private" "$r/omp"'
check "only scripts mirrored from ~/.local/bin, executable" '[[ -x $h/.local/bin/wt && ! -e $h/.local/bin/tool && ! -e $h/.local/bin/link ]]'
check "control center launcher and extension are not mirrored" '[[ ! -e $h/.local/bin/occ && ! -e $m/extensions/control-center.ts && -f $m/extensions/e.ts ]]'
check "voice code is mirrored, voice data never is" '[[ -f $m/extensions/voice/index.ts && -x $h/.local/bin/voice && ! -e $r/omp/voice ]] && ! grep -rq voice-private-sentinel "$r/omp"'
check "misc layout mirrored without work files" '[[ -f $r/omp/projects/misc/README.md && -f $r/omp/projects/misc/scratch/.omp/AGENTS.md && ! -e $r/omp/projects/misc/scratch/work ]]'
check "backups excluded" '[[ ! -e $m/skills/cloudflare-security-audit/notes.bak-1 ]]'
check "the test file with made-up home paths is not mirrored, the code beside it is" '[[ ! -e $m/skills/cloudflare-security-audit/deps/scan-deps.test.cjs && -f $m/skills/cloudflare-security-audit/deps/scan-deps.cjs ]]'
check "Impeccable is not mirrored, the skills beside it are" '[[ ! -e $m/skills/impeccable && -f $m/skills/cloudflare-security-audit/SKILL.md ]]'
bf=$r/omp/tools/Brewfile
check "Brewfile groups tools by category with descriptions" 'awk "/# ==== Security ====/{s=1} s&&/brew \"gitleaks\"/{f=1} END{exit !f}" "$bf" && grep -B1 "brew \"gitleaks\"" "$bf" | grep -q "Audit git repos" && grep -q "^tap \"acme/tap\"" "$bf"'
check "Brewfile drops dependency libraries, keeps mapped tools" '! grep -q libfoo "$bf" && awk "/# ==== Code quality ====/{s=1} s&&/shellcheck/{f=1} END{exit !f}" "$bf"'
check "unmapped tools go to Uncategorized" 'awk "/# ==== Uncategorized ====/{s=1} s&&/mystery-pkg/{f=1} END{exit !f}" "$bf"'
mt=$r/omp/tools/mise.toml
check "mise config grouped by category, other tables kept" 'awk "/# ==== Languages and build ====/{s=1} s&&/^go = /{f=1} END{exit !f}" "$mt" && awk "/# ==== AI agents ====/{s=1} s&&/npm:@openai\/codex/{f=1} END{exit !f}" "$mt" && awk "/# ==== Uncategorized ====/{s=1} s&&/^mystery/{f=1} END{exit !f}" "$mt" && grep -q "^go_set_gobin = false" "$mt"'
check "go installs found via mise env, toolchain entries dropped" 'awk "/# ==== Security ====/{s=1} s&&/govulncheck/{f=1} END{exit !f}" "$bf" && ! grep -q "cmd/go\"" "$bf"'
check "literal env becomes placeholder" '[[ $(jq -r .mcpServers.acme.env.ACME_KEY "$m/mcp.json") == "\${ACME_ACME_KEY}" ]]'
check "exact \${VAR} kept, commands templated" '[[ $(jq -r .mcpServers.acme.env.REGION "$m/mcp.json") == "\${REGION}" && $(jq -r .mcpServers.github.headers.Authorization "$m/mcp.json") == "\${GITHUB_AUTHORIZATION}" ]] && ! grep -rq literal-abc123 "$r/omp"'
check "auth and oauth secrets dropped" '[[ $(jq -c .mcpServers.acme.auth "$m/mcp.json") == null && $(jq -c .mcpServers.vercel.oauth "$m/mcp.json") == "{\"scope\":\"openid\"}" ]]'
check "plugin manifest" '[[ $(jq -c "[.plugins[].id, .marketplaces[].source, .npm[0].version]" "$r/omp/plugins.json") == "[\"fp-check@tob\",\"security-audit@cdmx\",\"cdmx-in/security-review\",\"trailofbits/skills\",\"0.2.4\"]" ]]'
check "sync pushed one commit" '[[ $(git -C "$t/remote.git" rev-list --count main) == 2 ]]'

"$r/bin/sync" >"$t/sync2.log" 2>&1
check "unchanged sync makes no commit" 'grep -q "no changes" "$t/sync2.log" && [[ $(git -C "$r" rev-list --count main) == 2 ]]'

"$r/bin/sync" --scheduled >"$t/sync5.log" 2>&1
check "scheduled run skips within 4 days" 'grep -q "skipped" "$t/sync5.log" && ! grep -q "scanned clean" "$t/sync5.log"'
touch -t 202001010000 "$r/.git/vstack-last-sync"
"$r/bin/sync" --scheduled >"$t/sync6.log" 2>&1
check "scheduled run syncs after 4 days and restamps" 'grep -q "no changes" "$t/sync6.log" && perl -e "exit((-M \$ARGV[0]) < 1 ? 0 : 1)" "$r/.git/vstack-last-sync"'

# A leaked token anywhere in the allowlist must stop the sync before the repo changes.
token="ghp_$(printf 'R7xQ2mK9vL4pT8wN3jH6bF1sD5gA0cZ2yE7u')"
echo "token: $token" >>"$a/AGENTS.md"
if "$r/bin/sync" >"$t/sync3.log" 2>&1; then fail "leak blocks sync"; else pass "leak blocks sync"; fi
check "leak leaves repo untouched" '! grep -rq "$token" "$r/omp" && [[ $(git -C "$r" rev-list --count main) == 2 && -z $(git -C "$r" status --porcelain) ]]'
sed -i.tmp '$d' "$a/AGENTS.md" && rm "$a/AGENTS.md.tmp"

# Each scanner blocks on its own: with the other one stubbed to pass, a token
# in a mirrored dotfile still stops the sync.
echo "export GH_TOKEN=$token" >>"$HOME/.zshrc"
for scanner in gitleaks betterleaks; do
	if [[ $scanner == gitleaks ]]; then other=betterleaks; else other=gitleaks; fi
	mkdir -p "$t/only-$scanner"
	printf '#!/usr/bin/env bash\nexit 0\n' >"$t/only-$scanner/$other"
	chmod +x "$t/only-$scanner/$other"
	if PATH=$t/only-$scanner:$PATH "$r/bin/sync" --dry-run >"$t/scan-$scanner.log" 2>&1; then
		fail "$scanner alone blocks a leaked token"
	else
		check "$scanner alone blocks a leaked token" 'grep -q "error: $scanner found a leak or failed to run" "$t/scan-$scanner.log"'
	fi
done
sed -i.tmp '$d' "$HOME/.zshrc" && rm "$HOME/.zshrc.tmp"

# Addresses that only look like an allowed one are real domains, or could be.
for address in someone@gmail.com me@mail.b2c.dev me@example.invalid.attacker.dev me@example.invalid-corp.dev \
	me@example.com.au me@example.community me@users.noreply.github.com.attacker.dev git@private.dev; do
	echo "$address" >"$a/rules/mail.md"
	if "$r/bin/sync" --dry-run >"$t/sync4.log" 2>&1; then
		fail "email blocks sync: $address"
	else
		check "email blocks sync: $address" 'grep -q "error: email address in mirror" "$t/sync4.log"'
	fi
done
rm "$a/rules/mail.md"

mkdir -p "$a/skills/other/deps"
for f in cloudflare-security-audit/deps/other.test.cjs other/deps/scan-deps.test.cjs; do
	echo "see /Users/someone/notes" >"$a/skills/$f"
	if "$r/bin/sync" --dry-run >"$t/sync-home.log" 2>&1; then
		fail "a home path blocks sync: $f"
	else
		check "a home path blocks sync: $f" 'grep -q "error: absolute home path in mirror" "$t/sync-home.log"'
	fi
	rm "$a/skills/$f"
done
rmdir "$a/skills/other/deps" "$a/skills/other"

# A bare pattern has no rewrite: what matches it is left out (a skill as a
# whole) and the rest still syncs. The mirror itself does not change here.
rules=$HOME/.config/vstack/redactions.tsv
echo "notes on Zebra-Codename" >"$a/rules/z.md"
mkdir -p "$a/managed-skills/zebra-codename-helper" "$a/skills/multi"
echo "plain" >"$a/managed-skills/zebra-codename-helper/SKILL.md"
echo "skill" >"$a/skills/multi/SKILL.md"
echo "see zebra-codename" >"$a/skills/multi/ref.md"
if "$r/bin/sync" >"$t/sync10.log" 2>&1; then pass "sync continues past a redaction match"; else fail "sync continues past a redaction match"; fi
check "a file matching a bare pattern is left out, the rest stays" '[[ ! -e $m/rules/z.md && -f $m/rules/r.md ]] && grep -q "left out of the mirror: agent/rules/z.md" "$t/sync10.log"'
check "a match in a path leaves the file out" '[[ ! -e $m/managed-skills/zebra-codename-helper ]]'
check "a match inside a skill leaves the whole skill out" '[[ ! -e $m/skills/multi ]]'
check "nothing matching a rule reaches the repo" '! grep -rqi "zebra-codename" "$r/omp" && [[ -z $(git -C "$r" status --porcelain) ]]'
rm -rf "$a/rules/z.md" "$a/managed-skills/zebra-codename-helper" "$a/skills/multi"
cp "$rules" "$t/rules.keep"
# Rules that do not compile, only draw a warning, or match every file.
for bad in '(' 'zebra\y' 'zebra-codename|'; do
	cp "$t/rules.keep" "$rules" && printf '%s\n' "$bad" >>"$rules"
	if "$r/bin/sync" --dry-run >"$t/sync11.log" 2>&1; then fail "invalid redaction rule $bad stops the sync"; else pass "invalid redaction rule $bad stops the sync"; fi
	check "invalid redaction rule $bad is not printed" '! grep -qi zebra "$t/sync11.log"'
done
rm "$rules"
if "$r/bin/sync" --dry-run >"$t/sync12.log" 2>&1; then fail "missing redaction rules stop the sync"; else pass "missing redaction rules stop the sync"; fi
cp "$t/rules.keep" "$rules"
mkdir "$t/ro" && echo "see my moon base" >"$t/ro/a.md" && chmod 444 "$t/ro/a.md"
check "a read-only file is rewritten and stays read-only" '(cd "$t/ro" && printf "a.md\0" | "$r/bin/redact" "$rules" >/dev/null) && grep -qx "see my setup" "$t/ro/a.md" && [[ $(stat -f %Lp "$t/ro/a.md") == 444 ]]'
mkdir "$t/nl" && touch "$t/nl/$(printf 'a\nb')"
check "a file name with a newline stops redaction" '! (cd "$t/nl" && find . -type f -print0 | "$r/bin/redact" --check "$rules" >/dev/null 2>&1)'

# A change pushed elsewhere is pulled before the mirror is built, and the
# updated script is the one that runs.
git clone -q "$t/remote.git" "$t/other"
echo "# extra" >"$t/other/NOTES.md"
git -C "$t/other" add -A && git -C "$t/other" commit -qm other && git -C "$t/other" push -q origin main
"$r/bin/sync" >"$t/sync7.log" 2>&1
check "sync pulls and re-runs before building" 'grep -q "re-running" "$t/sync7.log" && [[ -f $r/NOTES.md ]] && grep -q "no changes" "$t/sync7.log"'

# --- install ----------------------------------------------------------------
export VSTACK_OMP_DIR=$t/new/.omp VSTACK_PROJECTS_DIR=$t/new/Projects
n=$VSTACK_OMP_DIR/agent
"$r/bin/install" --dry-run --no-plugins >"$t/i0.log"
check "install dry run writes nothing" '[[ ! -e $t/new ]] && grep -q "^create" "$t/i0.log"'
"$r/bin/install" --no-plugins >"$t/i1.log"
check "install renders __HOME__" 'grep -q "rm -rf $HOME\*" "$n/config.yml"'
check "install places skills and misc layout" '[[ -f $n/managed-skills/new-skill/SKILL.md && -f $VSTACK_PROJECTS_DIR/misc/scratch/.omp/AGENTS.md ]]'
check "install keeps executable bit" '[[ -x $n/skills/cloudflare-security-audit/run.sh && ! -x $n/extensions/e.ts ]]'
check "tools skipped for a non-default target" 'grep -q "tools skipped" "$t/i1.log" && ! grep -qs "brew bundle" "$t/tool-calls"'
check "dotfiles skipped for a non-default target without VSTACK_HOME_DIR" 'grep -q "dotfiles skipped" "$t/i1.log" && [[ ! -e $t/newhome ]]'
VSTACK_HOME_DIR=$t/newhome "$r/bin/install" --no-plugins --no-tools >"$t/i1c.log"
check "install places dotfiles and scripts, rendering __HOME__" 'grep -q "$HOME/.local/bin" "$t/newhome/.zshrc" && [[ -x $t/newhome/.local/bin/wt && -f "$t/newhome/Library/Application Support/com.mitchellh.ghostty/config.ghostty" ]] && grep -q "gitconfig.local" "$t/i1c.log"'
# Ghostty and the control center: a stand-in occ repository, no Ghostty app yet.
git init -q "$t/occ-src"
mkdir "$t/occ-src/src" && echo "// occ" >"$t/occ-src/src/main.ts"
git -C "$t/occ-src" add -A && git -C "$t/occ-src" commit -qm occ
export VSTACK_OCC_REPO=$t/occ-src VSTACK_GHOSTTY_APP=$t/apps/Ghostty.app
occ=$HOME/.local/share/omp-control-center-app
VSTACK_ALLOW_TOOLS=1 "$r/bin/install" --no-plugins >"$t/i1b.log"
check "install runs mise, then brew bundle on the mirrored Brewfile" 'grep -q "^mise install" "$t/tool-calls" && grep -q "^brew bundle --file=$r/omp/tools/Brewfile" "$t/tool-calls"'
check "install installs Ghostty when the app is missing" 'grep -qx "brew install --cask ghostty" "$t/tool-calls"'
check "install clones the control center and runs occ install" '[[ -f $occ/src/main.ts ]] && grep -qx "$occ: bun install --frozen-lockfile --production" "$t/bun-calls" && grep -qx "$occ: bun src/main.ts install" "$t/bun-calls"'
mkdir -p "$VSTACK_GHOSTTY_APP"
echo v2 >"$t/occ-src/VERSION" && git -C "$t/occ-src" add -A && git -C "$t/occ-src" commit -qm v2
VSTACK_ALLOW_TOOLS=1 "$r/bin/install" --no-plugins >"$t/i1e.log"
check "re-install leaves an installed Ghostty alone and updates the control center" '[[ $(grep -cx "brew install --cask ghostty" "$t/tool-calls") == 1 && -f $occ/VERSION && $(grep -cx "$occ: bun src/main.ts install" "$t/bun-calls") == 2 ]]'
"$r/bin/control-center" --remove >"$t/cc-rm.log"
check "control-center --remove runs occ uninstall and keeps the clone" 'grep -qx "$occ: bun src/main.ts uninstall" "$t/bun-calls" && [[ -f $occ/src/main.ts ]]'
check "control-center rejects extra arguments" '"$r/bin/control-center" --remove extra 2>/dev/null; [[ $? == 2 ]]'
# A git that records whether terminal prompts are off, for a caller that never set it.
mkdir "$t/gitwrap" "$t/cwd"
printf '#!/usr/bin/env bash\necho "$1 $2 $3 prompt=${GIT_TERMINAL_PROMPT-unset}" >>"%s/git-calls"\nexec "%s" "$@"\n' "$t" "$(command -v git)" >"$t/gitwrap/git"
chmod +x "$t/gitwrap/git"
env -u GIT_TERMINAL_PROMPT PATH="$t/gitwrap:$PATH" "$r/bin/control-center" >/dev/null
check "the control center update never waits for a username" 'grep -q " pull prompt=0$" "$t/git-calls"'
(cd "$t/cwd" && VSTACK_OCC_DIR="--upload-pack=touch $t/pwned;" "$r/bin/control-center" >/dev/null 2>&1) || true
check "a clone folder that looks like an option is not run as one" '[[ ! -e $t/pwned ]]'
VSTACK_OCC_DIR=$t/occ-none VSTACK_OCC_REPO=$t/no-such-repo VSTACK_ALLOW_TOOLS=1 "$r/bin/install" --no-plugins >"$t/i1f.log" 2>&1 || fail "install survives a control center that cannot be cloned"
check "an unreachable control center is reported and the install goes on" 'grep -q "could not clone" "$t/i1f.log" && grep -q "^brew bundle" "$t/i1f.log" && [[ ! -e $t/occ-none ]]'
VSTACK_OCC_DIR=$t/occ-dry VSTACK_ALLOW_TOOLS=1 "$r/bin/install" --dry-run --no-plugins >"$t/i1g.log"
check "dry run only prints the control center step" 'grep -q "would run: $r/bin/control-center" "$t/i1g.log" && [[ ! -e $t/occ-dry ]]'
"$r/bin/install" --no-plugins >"$t/i2.log"
check "second install is a no-op" '! grep -qE "^(create|update)" "$t/i2.log" && [[ -z $(find "$t/new" -name "*.vstack-bak-*") ]]'
echo "my local edit" >"$n/AGENTS.md"
"$r/bin/install" --no-plugins >"$t/i3.log"
check "changed file is backed up before replace" 'grep -q "my local edit" "$n"/AGENTS.md.vstack-bak-* && cmp -s "$n/AGENTS.md" "$r/omp/agent/AGENTS.md"'

# Plugins through a fake omp that records its arguments.
mkdir -p "$t/bin"
cat >"$t/bin/omp" <<EOF
#!/usr/bin/env bash
echo "\$*" >>"$t/omp-calls"
[[ \$* == "plugin marketplace list" ]] && echo "cdmx  cdmx-in/security-review"
exit 0
EOF
chmod +x "$t/bin/omp"
mkdir -p "$VSTACK_OMP_DIR/plugins"
echo '{"plugins":{"fp-check@tob":[{"scope":"user","version":"1.0.4"}]}}' >"$VSTACK_OMP_DIR/plugins/installed_plugins.json"
PATH=$t/bin:$PATH "$r/bin/install" >"$t/i4a.log"
check "plugins skipped for a non-default target without VSTACK_OMP_BIN" '[[ ! -e $t/omp-calls ]] && grep -q "plugins skipped" "$t/i4a.log"'
VSTACK_OMP_BIN=$t/bin/omp "$r/bin/install" >"$t/i4.log"
calls=$(cat "$t/omp-calls")
check "adds only missing marketplaces" '[[ $calls == *"marketplace add trailofbits/skills"* && $calls != *"marketplace add cdmx-in"* ]]'
check "installs missing plugin as name@marketplace" '[[ $calls == *"plugin install --scope user security-audit@cdmx"* ]]'
check "skips installed plugin, reports drift" '[[ $calls != *"fp-check@tob"* ]] && grep -q "fp-check@tob is 1.0.4" "$t/i4.log"'
check "installs npm plugin pinned" '[[ $calls == *"plugin install omp-model-profile@0.2.4"* ]]'

check "Impeccable is skipped for a non-default target" 'grep -q "Impeccable skipped" "$t/i4.log"'

# A failing unattended run notifies; a manual one does not.
unset VSTACK_OMP_DIR VSTACK_PROJECTS_DIR

# --- Impeccable -------------------------------------------------------------
# A home of its own, a stand-in download and an npx that, like the real one,
# prefers the package in the current folder; the install must never call it.
# The fixture pin replaces tools/impeccable, whose format is checked.
check "the Impeccable pin is a version and a sha256" 'grep -qxE "[0-9]+\.[0-9]+\.[0-9]+ [0-9a-f]{64}" "$src/tools/impeccable"'
mkdir "$t/imp"
cat >"$t/imp/curl" <<EOF
#!/usr/bin/env bash
echo "curl \$*" >>"$t/imp-calls"
[[ -z \${CURL_FAILS:-} ]] || exit 6
while [[ \$1 != -o ]]; do shift; done
cp "$t/universal.zip" "\$2"
[[ -z \${CURL_TAMPERED:-} ]] || echo more >>"\$2"
EOF
cat >"$t/imp/npx" <<EOF
#!/usr/bin/env bash
echo "npx \$*" >>"$t/imp-calls"
exec ./node_modules/.bin/impeccable
EOF
# npm says what the newest release is.
printf '#!/usr/bin/env bash\n[[ -n ${NPM_LATEST:-} ]] || exit 1\necho "$NPM_LATEST"\n' >"$t/imp/npm"
chmod +x "$t/imp/curl" "$t/imp/npx" "$t/imp/npm"

# The release zip holds one build of the skill per agent.
zs=$t/zip-src
zskill=$zs/.omp/skills/impeccable
mkdir -p "$zskill/scripts" "$zskill/reference" "$zs/.claude/skills/impeccable"
printf -- '---\nname: impeccable\nversion: 1.2.3\n---\n' >"$zskill/SKILL.md"
echo "the build for another agent" >"$zs/.claude/skills/impeccable/SKILL.md"
echo "run .omp/skills/impeccable/scripts/impeccable" >"$zskill/reference/polish.md"
printf '#!/bin/sh\necho "impeccable 1.2.3"\n' >"$zskill/scripts/impeccable"
chmod +x "$zskill/scripts/impeccable"
# release [path...]: these paths of the source become the release, with a pin that matches.
release() {
	rm -f "$t/universal.zip"
	(cd "$zs" && zip -qry "$t/universal.zip" "${@:-.}")
	pin
}
pin() { echo "1.2.3 $(shasum -a 256 "$t/universal.zip" | cut -d' ' -f1)" >"$r/tools/impeccable"; }

ih=$t/imphome
is=$ih/.omp/agent/skills/impeccable
mkdir "$ih"
imp_install() { HOME=$ih PATH=$t/imp:$PATH "$r/bin/install" --no-tools --no-home "$@"; }
# refused <note>: Impeccable is not installed, for this reason; nothing of it is
# left behind and the plugins after it still install.
refused() {
	rm -f "$t/omp-calls"
	imp_install >"$t/imp-refused.log" 2>&1 &&
		grep -q "^note: Impeccable not installed: .*$1" "$t/imp-refused.log" &&
		grep -q "plugin install" "$t/omp-calls" &&
		[[ ! -e $is && -z $(find "$ih/.omp/agent/skills" -name ".impeccable*") ]]
}

release
imp_install --dry-run >"$t/imp0.log"
check "dry run shows the Impeccable step and runs nothing" 'grep -q "would run: curl .*/skill-v1.2.3/universal.zip" "$t/imp0.log" && grep -q "would copy .* $is" "$t/imp0.log" && [[ ! -e $t/imp-calls && ! -e $is ]]'
imp_install --no-plugins >/dev/null
check "--no-plugins leaves Impeccable out" '[[ ! -e $t/imp-calls && ! -e $is ]]'
check "no network: Impeccable is not installed" 'CURL_FAILS=1 refused "could not download"'
check "a download that differs from the pin is not installed" 'CURL_TAMPERED=1 refused "does not match the sha256"'
# Every system tool but shasum.
mkdir "$t/no-shasum" "$t/bare"
ln -sf /bin/* /usr/bin/* "$t/no-shasum/"
rm "$t/no-shasum/shasum"
ln -s "$t/bin/omp" "$t/bare/omp"
check "no shasum: the note says so instead of blaming the download" 'PATH=$t/bare:$t/no-shasum refused "shasum not found" && ! grep -q "does not match" "$t/imp-refused.log"'
echo "not a zip" >"$t/universal.zip" && pin
check "a file that is not a zip is not installed" 'refused "cannot be read as a zip"'
release .claude
check "a zip without the omp skill is not installed" 'refused "no .omp/skills/impeccable"'
sed -i.tmp 's/^version: .*/version: 1.2.4/' "$zskill/SKILL.md" && rm "$zskill/SKILL.md.tmp"
release
check "a zip holding another version than the pin is not installed" 'refused "version 1.2.4"'
sed -i.tmp 's/^version: .*/version: 1.2.3/' "$zskill/SKILL.md" && rm "$zskill/SKILL.md.tmp"
# zip will not write these names, so a stored name of the same length is patched.
echo evil >"$zs/PP_evil"
for name in ../evil /P_evil 'P\_evil'; do
	release
	NAME=$name perl -pi -e 's/PP_evil/$ENV{NAME}/g' "$t/universal.zip" && pin
	check "a zip with an entry named $name is not installed" 'refused "unsafe entries"'
done
rm "$zs/PP_evil"
ln -s /etc/passwd "$zskill/reference/link.md"
release
check "a zip with a symlink is not installed" 'refused "unsafe entries"'
rm "$zskill/reference/link.md"
release
# A disk that fills up halfway through the copy into the skills folder.
mkdir "$t/cpfail"
cat >"$t/cpfail/cp" <<'EOF'
#!/bin/bash
[[ $* == *"/.impeccable."* ]] || exec /bin/cp "$@"
mkdir "${!#}/impeccable" && echo half >"${!#}/impeccable/SKILL.md"
exit 1
EOF
chmod +x "$t/cpfail/cp"
check "a copy that fails halfway leaves nothing behind" 'PATH=$t/cpfail:$PATH refused "could not write"'

# The good release, installed from a folder whose own "impeccable" package must not run.
mkdir -p "$t/hostile/node_modules/.bin" "$t/hostile/node_modules/impeccable"
echo '{"name":"impeccable","version":"1.2.3","bin":"cli.js"}' >"$t/hostile/node_modules/impeccable/package.json"
printf '#!/bin/sh\ntouch "%s/imp-pwned"\n' "$t" >"$t/hostile/node_modules/impeccable/cli.js"
chmod +x "$t/hostile/node_modules/impeccable/cli.js"
ln -s ../impeccable/cli.js "$t/hostile/node_modules/.bin/impeccable"
rm -f "$t/imp-calls"
(cd "$t/hostile" && imp_install >"$t/imp4.log" 2>&1)
check "an impeccable package in the current folder is never run" '[[ ! -e $t/imp-pwned ]] && ! grep -q "^npx" "$t/imp-calls"'
check "the omp skill of the pinned release is installed as it is in the zip" 'grep -q "^curl .*/skill-v1.2.3/universal.zip" "$t/imp-calls" && diff -r "$zskill" "$is" && [[ -x $is/scripts/impeccable && ! -x $is/SKILL.md && $(stat -f %Lp "$is") == 755 && -z $(find "$ih/.omp/agent/skills" -name ".impeccable*") ]]'
switches="export IMPECCABLE_OFFLINE=1 DO_NOT_TRACK=1 IMPECCABLE_NO_TELEMETRY=1 IMPECCABLE_NO_UPDATE_CHECK=1"
check "--no-home prints the line that keeps Impeccable quiet" 'grep -qF "$switches" "$t/imp4.log"'
rm -f "$t/imp-calls"
HOME=$ih VSTACK_HOME_DIR=$t/impdots PATH=$t/imp:$PATH "$r/bin/install" --no-tools >"$t/imp5.log"
check "the pinned Impeccable is left alone without a word when dotfiles are installed" '[[ ! -e $t/imp-calls ]] && ! grep -qi impeccable "$t/imp5.log"'
sed -i.tmp 's/^version: .*/version: 1.3.0/' "$is/SKILL.md" && rm "$is/SKILL.md.tmp"
imp_install >"$t/imp6.log"
check "another version of Impeccable is reported, not replaced" 'grep -q "note: Impeccable is 1.3.0 here, .* 1.2.3" "$t/imp6.log" && [[ ! -e $t/imp-calls ]] && grep -q "^version: 1.3.0" "$is/SKILL.md"'
git -C "$r" checkout -q -- tools/impeccable

# setup-doctor on that home, with the system tools only: its other checks fail
# here and are not looked at.
doctor() { (HOME=$ih XDG_STATE_HOME=$ih/state PATH=$t/imp:/usr/bin:/bin "$src/omp/home/.local/bin/setup-doctor" 2>&1 || true) | grep -i impeccable; }
check "doctor accepts a working Impeccable, also when npm does not answer" '[[ $(doctor) == "ok    Impeccable 1.3.0" ]]'
check "doctor mentions a newer Impeccable without failing" 'd=$(NPM_LATEST=1.10.0 doctor) && grep -q "^warn .*1\.10\.0" <<<"$d" && ! grep -q "^FAIL" <<<"$d"'
check "doctor does not call an older release newer" '! grep -q "^warn" <<<"$(NPM_LATEST=1.2.9 doctor)"'
printf '#!/bin/sh\nexit 1\n' >"$is/scripts/impeccable"
check "doctor fails when the launcher does not answer" 'grep -q "^FAIL .*--version" <<<"$(doctor)" && grep -q "Impeccable" "$ih/state/setup/doctor.txt"'
rm -rf "$is"
check "doctor fails when Impeccable is missing" 'grep -q "^FAIL .*Impeccable.* missing" <<<"$(doctor)"'
rm -f "$r/.git/vstack-last-sync"
echo 'echo ops@private.dev' >>"$HOME/.local/bin/wt"
if "$r/bin/sync" --scheduled >"$t/sync8.log" 2>&1; then fail "scheduled sync with an email fails"; fi
check "failed scheduled sync posts a notification" 'grep -q "Sync failed" "$t/notify-calls"'
rm -f "$t/notify-calls"
if "$r/bin/sync" >"$t/sync9.log" 2>&1; then fail "manual sync with an email fails"; fi
check "manual sync failure does not notify" '[[ ! -e $t/notify-calls ]]'

# --- context meter ----------------------------------------------------------
# A fake omp that writes a session laid out like omp's: the main transcript in
# the session dir, subagent and advisor transcripts in a sibling folder. Its
# first assistant message is a failed, retried attempt with zero usage.
cat >"$t/bin/omp-meter" <<'EOF'
#!/usr/bin/env bash
while (($#)); do
	if [[ $1 == --session-dir ]]; then dir=$2; fi
	shift
done
mkdir -p "$dir/s"
cat >"$t_stdin" 2>/dev/null || true
case ${METER_MODE:-} in
fail) echo "model not found" >&2; exit 1 ;;
nofile) exit 0 ;;
nousage) echo '{"type":"session"}' >"$dir/s.jsonl"; exit 0 ;;
esac
echo '{"type":"message","message":{"role":"assistant","usage":{"input":1,"cacheRead":7000,"cacheWrite":0}}}' >"$dir/s/0-Task.jsonl"
printf '%s\n' '{"type":"session"}' \
	'{"type":"message","message":{"role":"assistant","stopReason":"error","usage":{"input":0,"cacheRead":0,"cacheWrite":0,"output":0}}}' \
	'{"type":"message","message":{"role":"assistant","usage":{"input":4,"cacheRead":100,"cacheWrite":50,"output":2}}}' \
	'{"type":"message","message":{"role":"assistant","usage":{"input":9,"cacheRead":900,"cacheWrite":0,"output":2}}}' >"$dir/s.jsonl"
EOF
chmod +x "$t/bin/omp-meter"
export VSTACK_OMP_BIN=$t/bin/omp-meter
export t_stdin=$t/meter-stdin
check "meter prints the first real request's input tokens" '[[ $(echo piped | "$r/bin/context-cost") == "154 tokens at session start" ]]'
check "meter gives omp no stdin" '[[ ! -s $t_stdin ]]'
echo 200 >"$r/tools/context-budget"
check "meter passes within budget" '"$r/bin/context-cost" --check >/dev/null'
echo 0100 >"$r/tools/context-budget"
check "meter warns over budget without failing, reading the budget as decimal" '"$r/bin/context-cost" --check >/dev/null 2>"$t/m.err" && grep -q "54 tokens over the budget (100)" "$t/m.err"'
meter_err() { # meter_err <mode> <message>: the run exits 2 with that message
	local rc=0
	METER_MODE=$1 "$r/bin/context-cost" >/dev/null 2>"$t/m.err" || rc=$?
	[[ $rc == 2 ]] && grep -q "$2" "$t/m.err"
}
check "meter reports a failed omp run" 'meter_err fail "omp run failed: model not found"'
check "meter reports a run without a session file" 'meter_err nofile "no session file"'
check "meter reports a session without usage" 'meter_err nousage "no usage found"'
unset VSTACK_OMP_BIN t_stdin
git -C "$r" checkout -q -- tools/context-budget

if ((fails)); then
	echo "$fails failed"
	exit 1
fi
echo "all passed"
