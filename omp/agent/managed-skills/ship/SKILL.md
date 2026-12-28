---
name: ship
description: "Read before planning a release or anything that runs unattended: \"deploy\", \"ship it\", \"is it live\", \"set up the checks\", CI, cron jobs and scheduled tasks, domains and DNS, environment variables, monitoring and alerts. Adds a gate before merge, checks the live thing after release, keeps a way back, and sets an alert for when it breaks."
---

# Ship

## 1. A gate before merge
- CI runs on every pull request: build, typecheck, lint, tests, and for a website a browser test of the main flow. Make it required where the plan allows (branch protection). No gate yet: add it first.
- Where a required check is not available (private repo on a free plan, Actions locked), fall back in this order: the hosting platform's build runs the gate and refuses to deploy on failure; a pre-push hook that installs itself on `npm install` or the project's setup command; merge only on green, and report the gate as advisory. Never change a repo's visibility or plan to get a gate; that is the owner's call.
- Secrets live in the platform's secret store, separate per environment; none in the repo or the build logs.

## 2. Release
- Ship through the normal path (pull request, merge, deploy). Never hand-edit production.
- Use a preview deploy when the platform offers one and check it before production.
- Database and config changes ship in an order that works with both the old and the new code.
- People keep pages open. A page opened before the release must still work after it, or tell the person to reload and then work. Test it: open the sign-in page and the main screens signed in, release, then sign in, submit a form and follow a link without reloading. If it breaks, fix the product, never the instructions to the owner: keep requests from the old page answerable, or detect the new version and reload without losing what was typed. Next.js: this is the `Failed to find Server Action` error; Vercel's Skew Protection reduces it, on Pro and Enterprise plans only and only while the old deployment is younger than its maximum age (12 hours by default on Pro), so the error still needs handling.

## 3. Check the live thing
- After release, use the real thing: load the real URL and walk the main flow, see the new change, read the platform logs for errors, check response codes. A green deploy is not proof the site works. Before telling the owner a web product is live for the first time or after a broad change, do the whole-product walk-through from `build` section 4 on the real URL with the real logins; after a small change, the changed flow and sign-in.
- Built content (CMS, generated pages): confirm the live page shows the latest content, not only that the build passed.
- Scheduled jobs: trigger once by hand, check the output, confirm the schedule and its timezone.
- Domains: DNS resolves, HTTPS is valid, `www` and `http` redirect correctly.

## 4. A way back
- Know the rollback before releasing: the previous deploy to promote, the commit to revert, the data to restore. Write it in the pull request or the report.

## 5. An alert when it breaks
- Something tells the owner when it fails: a deploy-failure notification, an uptime check on the main URL, a failed-job alert. Silent failure is the default to remove.

## Proof before "done"
- [ ] the gate running before merge: required on the default branch, or the fallback used and named
- [ ] the live URL or job checked after release, with output or a screenshot
- [ ] the rollback step written down
- [ ] the alert set up, and where it goes
- [ ] web apps: a page left open across the release still works or reloads itself, shown
