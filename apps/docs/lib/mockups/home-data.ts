// Content for the two docs home page mockups. Every href is a page in the
// coder/coder docs corpus; descriptions come from the sidebar manifest or the
// target page, so the mockups compare layouts, not copy.

export type Link = { title: string; href: string; description?: string; icon?: string };
// tone: "light" marks are white (drawn for dark backgrounds), "dark" marks are black;
// each is inverted only in the theme where it would vanish.
export type Logo = { name: string; href: string; logo: string; tone?: "light" | "dark" };

export const hero = {
  title: "Coder documentation",
  // docs/manifest/home.yml description.
  description:
    "Coder is a self-hosted platform for running AI coding agents and cloud development environments on the infrastructure you control.",
  primary: { title: "Start the Quickstart", href: "/get-started" },
  secondary: { title: "Install Coder", href: "/install" },
};

// The most frequent docs searches in Algolia over 30 days to Nov 18.
export const popular: Link[] = [
  { title: "Connect over SSH", href: "/workspaces/workspace-access#ssh" },
  { title: "Docker in workspaces", href: "/templates/extending-templates/docker-in-workspaces" },
  { title: "Reset a password", href: "/admin/users/password-auth" },
  { title: "OIDC sign-in", href: "/admin/users/oidc-auth" },
  { title: "TLS and reverse proxies", href: "/admin/setup#tls--reverse-proxy" },
  { title: "Port forwarding", href: "/workspaces/workspace-access/port-forwarding" },
  { title: "MCP server", href: "/mcp-server" },
];

// The "Common tasks" cards from coder/coder#32714 (docs/README.md).
export const commonTasks: Link[] = [
  {
    title: "Connect to a workspace",
    href: "/workspaces/workspace-access",
    description:
      "Connect over SSH, from VS Code or a JetBrains IDE, in code-server or a web terminal, or through forwarded ports.",
  },
  {
    title: "Docker in workspaces",
    href: "/templates/extending-templates/docker-in-workspaces",
    description:
      "Run Docker or Podman inside container-based workspaces with Sysbox, Envbox, rootless Podman, or a privileged sidecar.",
  },
  {
    title: "Manage users and sign-in",
    href: "/admin/users",
    description:
      "Set up single sign-on, reset passwords, and organize users into groups and roles.",
  },
  {
    title: "Configure the control plane",
    href: "/admin/setup",
    description:
      "Set the access URL, the wildcard domain for workspace apps, TLS certificates, and a reverse proxy.",
  },
  {
    title: "Git authentication",
    href: "/admin/external-auth",
    description:
      "Connect GitHub, GitLab, Bitbucket, and other OAuth providers so workspaces can clone and push.",
  },
  {
    title: "MCP server",
    href: "/mcp-server",
    description:
      "Give AI assistants tools and context for your deployment through the built-in Model Context Protocol (MCP) server.",
  },
];

// One door per audience. All of them are visible at once on the landing page;
// the in-docs mockup puts them in tabs, which Markdown can already express.
export const audiences: {
  id: string;
  eyebrow: string;
  // Short label for the in-docs tabs, so all four fit a phone-width tab bar.
  tab: string;
  title: string;
  description: string;
  icon: string;
  href: string;
  links: Link[];
}[] = [
  {
    id: "platform",
    eyebrow: "Platform teams",
    tab: "Platform",
    title: "Install and run Coder",
    description:
      "Deploy the control plane on your infrastructure, then secure, scale, and upgrade it.",
    icon: "download",
    href: "/install",
    links: [
      { title: "Installation requirements", href: "/install/server/requirements" },
      { title: "Production deployment process", href: "/install/production-deployment" },
      { title: "Install on Kubernetes", href: "/install/server/kubernetes" },
      { title: "Air-gapped deployments", href: "/install/prepare/airgap" },
      { title: "Configure the control plane", href: "/admin/setup" },
      { title: "Upgrade Coder", href: "/install/operate/upgrade" },
    ],
  },
  {
    id: "templates",
    eyebrow: "Template authors",
    tab: "Templates",
    title: "Build templates",
    description: "Define workspace infrastructure in Terraform, then publish and maintain it.",
    icon: "picture",
    href: "/templates",
    links: [
      { title: "Create a template", href: "/templates/creating-templates" },
      { title: "Extend templates", href: "/templates/extending-templates" },
      { title: "Parameters", href: "/templates/extending-templates/parameters" },
      { title: "Prebuilt workspaces", href: "/templates/extending-templates/prebuilt-workspaces" },
      { title: "Dev containers", href: "/templates/extending-templates/devcontainers" },
      { title: "Manage templates", href: "/templates/managing-templates" },
    ],
  },
  {
    id: "developers",
    eyebrow: "Developers",
    tab: "Developers",
    title: "Work in a workspace",
    description: "Open a workspace from your IDE, the terminal, or the browser.",
    icon: "terminal",
    href: "/workspaces",
    links: [
      { title: "Connect to a workspace", href: "/workspaces/workspace-access" },
      { title: "VS Code", href: "/workspaces/workspace-access/vscode" },
      { title: "JetBrains IDEs", href: "/workspaces/workspace-access/jetbrains" },
      { title: "Port forwarding", href: "/workspaces/workspace-access/port-forwarding" },
      { title: "Web terminal", href: "/workspaces/workspace-access/web-terminal" },
      { title: "code-server", href: "/workspaces/workspace-access/code-server" },
    ],
  },
  {
    id: "ai",
    eyebrow: "AI and agent teams",
    tab: "AI agents",
    title: "Run AI agents",
    description:
      "Delegate work to coding agents and control how AI is used across your deployment.",
    icon: "wand",
    href: "/coder-agents",
    links: [
      { title: "Coder Agents", href: "/coder-agents" },
      { title: "AI Governance", href: "/ai-governance" },
      { title: "Agent Firewall", href: "/ai-governance/agent-firewall" },
      { title: "AI Gateway clients", href: "/ai-governance/ai-gateway/clients" },
      { title: "Agent Relay", href: "/agent-relay" },
      { title: "MCP server", href: "/mcp-server" },
    ],
  },
];

export const logoRows: { label: string; logos: Logo[] }[] = [
  {
    label: "Connect from",
    logos: [
      { name: "VS Code", href: "/workspaces/workspace-access/vscode", logo: "logos/code.svg" },
      {
        name: "JetBrains",
        href: "/workspaces/workspace-access/jetbrains",
        logo: "logos/jetbrains.svg",
      },
      {
        name: "Cursor",
        href: "/workspaces/workspace-access/cursor",
        logo: "logos/cursor.svg",
        tone: "light",
      },
      {
        name: "Zed",
        href: "/workspaces/workspace-access/zed",
        logo: "logos/zed.svg",
        tone: "light",
      },
      {
        name: "Web terminal",
        href: "/workspaces/workspace-access/web-terminal",
        logo: "icons/computer-code.svg",
        tone: "dark",
      },
      {
        name: "SSH",
        href: "/workspaces/workspace-access#ssh",
        logo: "logos/terminal.svg",
        tone: "light",
      },
    ],
  },
  {
    label: "Run on",
    logos: [
      {
        name: "Kubernetes",
        href: "/install/server/kubernetes",
        logo: "icons/kubernetes.svg",
        tone: "dark",
      },
      { name: "Docker", href: "/install/server/docker", logo: "logos/docker.svg" },
      {
        name: "AWS",
        href: "/install/server/cloud/aws-marketplace",
        logo: "logos/aws.svg",
        tone: "light",
      },
      { name: "Azure", href: "/install/server/cloud/azure-vm", logo: "logos/azure.svg" },
      { name: "Google Cloud", href: "/install/server/cloud/compute-engine", logo: "logos/gcp.svg" },
      {
        name: "OpenShift",
        href: "/install/server/openshift",
        logo: "icons/openshift.svg",
        tone: "dark",
      },
    ],
  },
  {
    label: "Sign in with",
    logos: [
      { name: "GitHub", href: "/admin/users/github-auth", logo: "logos/github.svg", tone: "light" },
      {
        name: "Okta",
        href: "/admin/users/oidc-auth/configuring-okta",
        logo: "logos/okta.svg",
        tone: "light",
      },
      { name: "Microsoft", href: "/admin/users/oidc-auth/microsoft", logo: "logos/microsoft.svg" },
      { name: "Google", href: "/admin/users/oidc-auth/google", logo: "logos/google.svg" },
      {
        name: "Any OIDC provider",
        href: "/admin/users/oidc-auth",
        logo: "icons/key.svg",
        tone: "dark",
      },
      {
        name: "Passwords",
        href: "/admin/users/password-auth",
        logo: "icons/lock.svg",
        tone: "dark",
      },
    ],
  },
  {
    label: "Bring your agent",
    logos: [
      {
        name: "Claude Code",
        href: "/ai-governance/ai-gateway/clients/claude-code",
        logo: "logos/claude.svg",
      },
      {
        name: "Codex",
        href: "/ai-governance/ai-gateway/clients/codex",
        logo: "logos/openai-codex.svg",
        tone: "light",
      },
      {
        name: "GitHub Copilot",
        href: "/ai-governance/ai-gateway/clients/copilot",
        logo: "logos/github-copilot.svg",
        tone: "light",
      },
      { name: "Junie", href: "/ai-governance/ai-gateway/clients/junie", logo: "logos/junie.svg" },
      {
        name: "OpenCode",
        href: "/ai-governance/ai-gateway/clients/opencode",
        logo: "logos/opencode.svg",
        tone: "light",
      },
      {
        name: "Cursor agents",
        href: "/agent-relay/cursor",
        logo: "logos/cursor.svg",
        tone: "light",
      },
    ],
  },
];

// Top-level sections, with the icon and description from docs/manifest/*.yml.
export const sections: Link[] = [
  {
    title: "Get started",
    href: "/get-started",
    icon: "rocket",
    description:
      "Install Coder, build your first template, and launch your first workspace in this quickstart guide.",
  },
  {
    title: "Install",
    href: "/install",
    icon: "download",
    description:
      "Plan, prepare, install, validate, and operate a Coder deployment in your own infrastructure.",
  },
  {
    title: "Templates",
    href: "/templates",
    icon: "picture",
    description:
      "Learn how to author, publish, and maintain the Coder templates that define your workspaces.",
  },
  {
    title: "Workspaces",
    href: "/workspaces",
    icon: "users",
    description:
      "Guides for Coder end users on accessing, managing, and personalizing their workspaces.",
  },
  {
    title: "Coder Agents",
    href: "/coder-agents",
    icon: "wand",
    description:
      "Delegate development work to coding agents in your deployment with Coder Agents, a chat interface and API.",
  },
  {
    title: "AI Governance",
    href: "/ai-governance",
    icon: "ai_intelligence",
    description:
      "Govern AI usage at scale with AI Governance: Agent Firewall, AI Gateway, and reporting.",
  },
  {
    title: "Agent Relay",
    href: "/agent-relay",
    icon: "link",
    description:
      "Connect supported cloud-hosted AI agents to self-hosted Coder workspaces with Agent Relay.",
  },
  {
    title: "MCP server",
    href: "/mcp-server",
    icon: "plug",
    description:
      "Connect external AI coding agents to Coder using its built-in Model Context Protocol server.",
  },
  {
    title: "Administration",
    href: "/admin",
    icon: "wrench",
    description:
      "Guides for the template and deployment administrators who configure, secure, and operate Coder.",
  },
  {
    title: "Reference",
    href: "/reference",
    icon: "notes",
    description:
      "Reference for automating Coder through the REST API, command-line interface, and Agent API.",
  },
];
