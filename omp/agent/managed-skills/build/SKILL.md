---
name: build
description: "Read before planning any feature or change, however small: \"add…\", \"make it do…\", \"I want a page/tool/script that…\", new options, endpoints, commands or integrations. Writes checks from the ask before code, builds test-first, handles errors, and proves the real flow end to end plus one failure case."
---

# Build

Past reviews found the same defects again and again: the real path never run, error handling left out, input unchecked, and reports claiming more than was shown. This playbook prevents them.

## 1. Checks before code
- Turn the ask into 3 to 8 acceptance checks in plain words: what someone does and what they see. Include at least one failure check (bad input, an outside service down, empty data). Put them in the plan.
- Find how the repo already does this kind of thing and reuse it. A second way of doing the same thing is a defect.
- Unfamiliar library or API: look it up (Context7, official docs) before writing the call.

## 2. Test first
- Write the test for the first check, run it, and watch it fail for the right reason. Then write the code. Repeat per check.
- Tests assert what a user or caller sees, not internals. Mock only what is outside your control, and run once against the real thing when you can.

## 3. Errors and input are part of the feature
- Every outside call (network, file, database, subprocess) has a chosen behavior on failure: retry, a clear message, or stop. No silent catch-alls, no swallowed errors.
- Validate input where it enters (type, size, range, format) and reject it with a message that says what is wrong.
- Secrets come from env or the secret store, never from code, logs or error messages; each key gets only the access it needs.

## 4. Run it for real
- Run the actual flow the way a user would: the CLI with real arguments, the page in a browser, the endpoint with `curl` against a local or preview server. Unit tests alone are not proof.
- Run the failure check for real too.
- Before telling the owner it is ready to use, use the whole product the way they will, not only the part you changed. Sign in as each kind of user with the exact logins you are about to hand over. Open every screen from the navigation and do its main job with realistic data. Then the awkward paths: a wrong password, signing out and back in, refresh and the back button mid-task, phone width, and a page that was already open before the latest version started (open it, restart or release, then use it without reloading). Fix whatever fails before you report. The report carries the list: user, screen, action, result. On a live product use clearly marked test records and remove them afterwards; anything that would message, charge or delete for a real person is done on a preview instead, and the report says so. A small change to a product already handed over needs only the changed flow and sign-in.
- Read the full diff as a hostile reviewer, fix what you find, and repeat until a pass finds nothing.

## 5. Say only what you saw
- README, docs and the final report describe what the code does now, checked against the code. Every number and claim traces to output you saw; anything else is labeled unverified.

## Proof before "done"
- [ ] acceptance checks written in the plan before code
- [ ] at least one test that failed before the change and passes after
- [ ] the real flow run end to end (command and output, or a screenshot)
- [ ] one failure case run for real, with its result
- [ ] docs and report claims match the code
- [ ] for anything handed over to be used: the walk-through list, every row passing, including the page left open across the new version
