/** The `llms.txt` sections that come before the guides and the page index. */
export const llmsIntro: readonly string[] = [
  `## How to read these docs

1. Match the docs to the deployment. Run \`coder version\`; this file covers the latest release, and every other release has its own \`llms.txt\` under its version prefix (\`/docs/v2.36/llms.txt\`, \`/docs/@main/llms.txt\`).
2. Read one page at a time. Fetch a page as Markdown by replacing its trailing slash with \`.md\`. Use \`llms-full.txt\` only when you need the whole corpus in one file.
3. Start from the guides below for tasks, then use the page index for reference and settings.
4. Treat \`coder <command> --help\` as the source of truth for flags. The CLI reference pages are generated from it.`,
  `## Agent skills

Skills that teach coding agents (Claude Code, Codex, Cursor) to install, configure, and operate Coder. Install them before you start; they link back to these docs for details.

- [coder/skills](https://github.com/coder/skills): setup, templates, modules, and workspaces. Install with \`npx skills add coder/skills --global\`, or in Claude Code with \`claude plugin marketplace add coder/skills\` and \`claude plugin install coder-skills@coder-skills\`.
- [Admin skills](https://github.com/coder-prototypes/skills/tree/admin-skills): the same set plus troubleshoot, upgrade, and access, for people who run Coder for a team.
- [coder/registry skills](https://github.com/coder/registry/tree/main/.agents/skills): [coder-templates](https://github.com/coder/registry/blob/main/.agents/skills/coder-templates/SKILL.md) creates and updates Coder Registry workspace templates, and [coder-modules](https://github.com/coder/registry/blob/main/.agents/skills/coder-modules/SKILL.md) creates and updates Coder Registry modules with Terraform tests.`,
  `## Reference deployments

- [coder/workshops](https://github.com/coder/workshops): complete, working Coder deployments to copy and adapt. Start from the one closest to the user's infrastructure before you write a deployment from scratch.`,
];

/** Page slugs listed under `## Guides`, in reading order; each pre-move slug follows its new one. */
export const llmsGuides: readonly string[] = [
  "get-started",
  "install/plan",
  "install/server",
  "install/validate",
  "install/operate",
  "templates/template-from-scratch",
  "tutorials/template-from-scratch",
  "templates/troubleshooting",
  "admin/templates/troubleshooting",
  "admin/users",
  "admin/monitoring",
  "coder-agents/getting-started",
  "ai-coder/agents/getting-started",
];
