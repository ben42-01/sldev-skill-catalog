---
name: release-notes
description: "Use when asked for release notes, a changelog entry or what's new since the last release. Reads the commits and merged pull requests since the last tag and writes notes for users at the top of CHANGELOG.md."
---

# Release notes from git

Turn what changed since the last release into notes a user wants to read: what they can do now, what
works better, what's fixed. Not a commit log.

## 1. Find the range

- The last release: `git describe --tags --abbrev=0`. If there is no tag, ask the user which commit or
  date to start from; don't guess.
- The new version: ask, or take it from the user's request or the project's version file.

## 2. Collect what changed

- Commits: `git log <tag>..HEAD --no-merges --format='%h %s%n%b'`
- Merged pull requests, if `gh` is installed and logged in:
  `gh pr list --state merged --search "merged:>=<tag date>" --json number,title,body,labels --limit 200`
  (the tag date: `git log -1 --format=%cs <tag>`). PR titles and bodies usually explain the change
  better than the commits. Without `gh`, use the commits alone.

## 3. Sort and rewrite

Group under **New**, **Improved** and **Fixed**. For each item:

- Say what the user notices, in their words: "Exports now include archived projects", not "add
  includeArchived flag to exportQuery".
- One line each; link the PR (`#123`) when there is one.
- Merge several commits about one change into one line.

Leave out what users don't notice: CI, refactors, tests, dependency bumps, typo fixes in code. Keep one if
it changes behaviour (a dependency bump that fixes a crash is a fix). Put breaking changes first, under
**Breaking**, with what the user has to do.

## 4. Write CHANGELOG.md

Add the new section at the top, under the file's title, in the style already there. Create the file if
it's missing:

```markdown
# Changelog

## 1.4.0 (2026-11-28)

### New
- Export a board as CSV from its menu (#212)

### Fixed
- Page 3 was empty when the total was a multiple of the page size (#208)
```

Don't tag, commit or push: the user does that when they release.

## Example

Commits `a1b2 feat(export): add includeArchived to exportQuery`, `c3d4 chore: bump eslint`,
`e5f6 fix: Math.ceil in paginate` become:

- New: Exports now include archived projects
- Fixed: The last page of a list was empty when the total was a multiple of the page size

(The eslint bump is left out.)

## Check

Re-read the new section in CHANGELOG.md: every line traces to a commit or PR in the range, nothing in it
is a chore, and nothing user-visible from the range is missing. Fix it before you say it's done.
