---
name: bug-repro-first
description: "Use when asked to fix a bug, a regression or a failing behaviour. Reproduce it first with a test that fails for the bug's reason, then fix it and show the same test passing."
---

# Reproduce the bug before fixing it

A fix without a reproduction is a guess. Write the failing test first: it proves you understood the bug,
and it keeps the bug from coming back.

## 1. Understand the report

Write down, in one or two sentences: the input or steps, what happens, and what should happen. If the
report doesn't say what should happen, ask before going on.

## 2. Write a failing test

- Put it next to the existing tests for that code, in their style and framework.
- Make it as small as possible: the one input that shows the bug.
- Name it after the behaviour, not the ticket: `returns the last page when total is a multiple of size`.

## 3. Run it and watch it fail

Run only that test. It must fail, and for the bug's reason: the wrong value, the exception from the
report. A test that fails for another reason (a typo, a missing import, a setup error) doesn't reproduce
anything; fix the test until it fails the right way.

Don't touch the code under test before this step is done.

## 4. If you can't reproduce it

Stop and say so: what you tried, what happened instead, and what you'd need (an exact input, logs, the
version, an environment). Don't write a fix for a bug you couldn't make happen.

## 5. Fix it

Make the smallest change that makes the test pass. Leave unrelated cleanups for another change.

## 6. Show it passing

Run the same test again and show it passing, then the rest of the suite (or the part around the change)
to show nothing else broke.

## Example

Report: "Page 3 is empty when there are exactly 30 users and 10 per page."

```ts
it('returns the last page when total is a multiple of size', () => {
  expect(paginate(users(30), { page: 3, size: 10 })).toHaveLength(10)
})
```

Before the fix: `expected length 10, got 0`. The bug: `pages = Math.floor(total / size)` counted 2 pages,
not 3. After changing it to `Math.ceil`: the test passes, and so does the full suite (214 passed).

## Check

Your final message shows the test failing before the fix (its output) and passing after it, plus the wider
run. If either is missing, you're not done.
