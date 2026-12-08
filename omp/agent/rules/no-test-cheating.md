---
description: Never skip, focus, or silence tests/checks to get green
condition: '(\b(it|test|describe)\.(only|skip)\(|\bx(it|describe)\(|@ts-(ignore|nocheck)|eslint-disable|#\s*type:\s*ignore|pytest\.mark\.skip|#\[ignore\]|\bt\.Skip\(|unimplemented!\()'
scope: "tool:edit(*), tool:write(*)"
repeatMode: always
---
Fix the code or the test's real expectation. Never suppress, skip, or stub. If truly required, stop and report why.
