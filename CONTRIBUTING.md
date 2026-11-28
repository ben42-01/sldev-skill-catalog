# Contributing

Thanks for adding to the catalog. Every entry is reviewed by a maintainer, because a skill is an instruction
an agent follows with its user's permissions. The bar is: useful, honest about what it does, and safe.

## Add a skill

1. Make `skills/<id>/` with a kebab-case id.
2. Write `SKILL.md`. Its front matter `name` is the id, and its `description` says *when* an agent should use
   it (that's what agents match on):

   ```markdown
   ---
   name: prove-it
   description: "Use before reporting a code change as done: ..."
   ---
   ```

3. Write `entry.yml` next to it:

   ```yaml
   id: prove-it
   kind: skill
   title: Prove it before saying done
   summary: Makes the agent show test output and a reproduced fix before it claims success.
   category: quality
   tags: [testing, verification]
   agents: [any]
   needs: []
   network: false
   writes: []
   author: your-github-name
   license: Apache-2.0
   version: 1.0.0
   ```

4. Run `npm ci && npm run check && npm test && npm run build`, and commit `catalog.json` with your entry.
5. Try it: `npx skills add ./ --skill <id>` in a throwaway folder, then run it with at least two agents.

## The rules

- **Any agent**: plain Markdown, no agent-specific syntax unless `agents:` lists which ones.
- **Ends with a check**: the last step proves the work (tests, a re-read, a lint) before the agent says done.
- **Honest trust line**: `writes`, `needs` and `network` match what the skill tells the agent to do.
- **Risky commands need a reason**: if `SKILL.md` mentions `git push`, `rm -rf`, `sudo`, `curl` or `wget`,
  say why under `allow:` in entry.yml (`npm run check` asks for it). `curl` and `wget` also mean `network: true`.
- **No pushing, deploying or posting** unless that is the skill's job, and then only after asking the user.
- **No secrets**: MCP entries list env var *names*, never values. Nothing reads `~/.ssh`, browser profiles
  or other tools' configs.
- **Small**: `SKILL.md` at most 300 lines; put long references in side files the agent opens when needed.
- Bump `version` when you change a skill's text.

## Workflows, packs and MCP servers

- A **workflow** (`workflows/<id>/entry.yml`) has the same fields as a skill plus `skills: [...]` in order,
  and a `README.md` saying when each step runs.
- A **pack** (`packs/<id>.yml`) has `id, kind: pack, title, summary, category, author, license, version`,
  `skills: [...]` and `mcp: [...]`. Its agents, needs, writes and network are worked out from its parts.
- An **MCP server** (`mcp/<id>.yml`) has the common fields plus `network`, `transport` (`stdio` with
  `command`/`args`, or `http` with `url`), `env` (names only), `homepage` and `ours` (true if this repo
  publishes it).
