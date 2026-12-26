import { z } from "zod";
import { env } from "../../config/env.js";
import type { ToolDefinition } from "./tool.types.js";

const SANDBOX_ISSUES = [
  {
    number: 101,
    title: "Duplicate Stripe charge on double-click checkout",
    state: "open",
    labels: ["bug", "payments"],
    author: "alex-dev",
    body: "Users clicking Pay twice within 300ms occasionally trigger two payment intents.",
    url: "https://github.com/relayflow/demo-app/issues/101",
  },
  {
    number: 102,
    title: "OAuth token refresh returns 401 loop after idle session",
    state: "open",
    labels: ["bug", "auth"],
    author: "priya-sre",
    body: "Refresh token rotation fails when two tabs refresh simultaneously.",
    url: "https://github.com/relayflow/demo-app/issues/102",
  },
  {
    number: 103,
    title: "Memory spike when exporting >50k rows to CSV",
    state: "open",
    labels: ["performance"],
    author: "sam-eng",
    body: "Buffer accumulates entire CSV string in memory instead of streaming.",
    url: "https://github.com/relayflow/demo-app/issues/103",
  },
];

function buildGitHubHeaders(): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: "application/vnd.github+json",
    "User-Agent": "RelayFlow-Agent/1.0",
    "X-GitHub-Api-Version": "2022-11-28",
  };
  if (env.GITHUB_TOKEN) {
    headers.Authorization = `Bearer ${env.GITHUB_TOKEN}`;
  }
  return headers;
}

export const githubGetIssuesTool: ToolDefinition<{
  owner: z.ZodDefault<z.ZodString>;
  repo: z.ZodDefault<z.ZodString>;
  state: z.ZodDefault<z.ZodEnum<["open", "closed", "all"]>>;
  label: z.ZodOptional<z.ZodString>;
  limit: z.ZodDefault<z.ZodNumber>;
}> = {
  name: "github_get_issues",
  description:
    "Fetches GitHub issues from a repository. Safe read-only operation; falls back to sandbox issues when targeting demo repo without a live token.",
  riskLevel: "READ",
  inputSchema: z.object({
    owner: z
      .string()
      .min(1)
      .default(env.GITHUB_DEFAULT_OWNER)
      .describe("GitHub repository owner or organization"),
    repo: z
      .string()
      .min(1)
      .default(env.GITHUB_DEFAULT_REPO)
      .describe("GitHub repository name"),
    state: z.enum(["open", "closed", "all"]).default("open").describe("Issue state filter"),
    label: z.string().optional().describe("Optional label filter such as 'bug'"),
    limit: z.number().int().min(1).max(10).default(5).describe("Maximum issues to return"),
  }),
  async execute(input) {
    const isDemoTarget = input.owner === "relayflow" && input.repo === "demo-app";
    if (isDemoTarget && !env.GITHUB_TOKEN) {
      const filtered = SANDBOX_ISSUES.filter((issue) => {
        const stateMatch = input.state === "all" || issue.state === input.state;
        const labelMatch = !input.label || issue.labels.includes(input.label.toLowerCase());
        return stateMatch && labelMatch;
      }).slice(0, input.limit);

      return {
        mode: "sandbox",
        repository: `${input.owner}/${input.repo}`,
        count: filtered.length,
        issues: filtered,
      };
    }

    const params = new URLSearchParams({
      state: input.state,
      per_page: String(input.limit),
    });
    if (input.label) params.set("labels", input.label);

    const url = `https://api.github.com/repos/${encodeURIComponent(input.owner)}/${encodeURIComponent(input.repo)}/issues?${params.toString()}`;
    const response = await fetch(url, {
      headers: buildGitHubHeaders(),
      signal: AbortSignal.timeout(8000),
    });

    if (!response.ok) {
      const text = await response.text();
      throw new Error(`GitHub API error (${response.status}): ${text.slice(0, 200)}`);
    }

    const rawIssues = (await response.json()) as Array<{
      number: number;
      title: string;
      state: string;
      labels: Array<{ name: string }>;
      user: { login: string } | null;
      body: string | null;
      html_url: string;
      pull_request?: unknown;
    }>;

    const issues = rawIssues
      .filter((item) => !item.pull_request)
      .slice(0, input.limit)
      .map((item) => ({
        number: item.number,
        title: item.title,
        state: item.state,
        labels: item.labels.map((l) => l.name),
        author: item.user?.login ?? "unknown",
        body: (item.body ?? "").slice(0, 600),
        url: item.html_url,
      }));

    return {
      mode: "live",
      repository: `${input.owner}/${input.repo}`,
      count: issues.length,
      issues,
    };
  },
};

export const githubPostCommentTool: ToolDefinition<{
  owner: z.ZodDefault<z.ZodString>;
  repo: z.ZodDefault<z.ZodString>;
  issueNumber: z.ZodNumber;
  body: z.ZodString;
}> = {
  name: "github_post_comment",
  description:
    "Posts a public comment on a GitHub issue or pull request. Side-effecting WRITE action requiring human approval.",
  riskLevel: "WRITE",
  inputSchema: z.object({
    owner: z.string().min(1).default(env.GITHUB_DEFAULT_OWNER).describe("GitHub repository owner"),
    repo: z.string().min(1).default(env.GITHUB_DEFAULT_REPO).describe("GitHub repository name"),
    issueNumber: z.number().int().positive().describe("Issue or PR number to comment on"),
    body: z.string().min(5).max(5000).describe("Markdown comment body"),
  }),
  async execute(input, ctx) {
    if (!env.GITHUB_TOKEN) {
      return {
        mode: "sandbox",
        repository: `${input.owner}/${input.repo}`,
        issueNumber: input.issueNumber,
        commentId: `sbx_${ctx.runId.slice(0, 8)}`,
        postedBody: input.body,
        url: `https://github.com/${input.owner}/${input.repo}/issues/${input.issueNumber}#sandbox-comment`,
        note: "Executed in sandbox mode (set GITHUB_TOKEN in .env for live GitHub comments).",
      };
    }

    const url = `https://api.github.com/repos/${encodeURIComponent(input.owner)}/${encodeURIComponent(input.repo)}/issues/${input.issueNumber}/comments`;
    const response = await fetch(url, {
      method: "POST",
      headers: {
        ...buildGitHubHeaders(),
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ body: input.body }),
      signal: AbortSignal.timeout(8000),
    });

    if (!response.ok) {
      const text = await response.text();
      throw new Error(`GitHub comment failed (${response.status}): ${text.slice(0, 200)}`);
    }

    const data = (await response.json()) as { id: number; html_url: string; body: string };
    return {
      mode: "live",
      repository: `${input.owner}/${input.repo}`,
      issueNumber: input.issueNumber,
      commentId: data.id,
      url: data.html_url,
      postedBody: data.body,
    };
  },
};

export const githubCreateIssueTool: ToolDefinition<{
  owner: z.ZodDefault<z.ZodString>;
  repo: z.ZodDefault<z.ZodString>;
  title: z.ZodString;
  body: z.ZodString;
  labels: z.ZodOptional<z.ZodArray<z.ZodString>>;
}> = {
  name: "github_create_issue",
  description:
    "Creates a new GitHub issue in a repository. Side-effecting WRITE action requiring human approval.",
  riskLevel: "WRITE",
  inputSchema: z.object({
    owner: z.string().min(1).default(env.GITHUB_DEFAULT_OWNER).describe("GitHub repository owner"),
    repo: z.string().min(1).default(env.GITHUB_DEFAULT_REPO).describe("GitHub repository name"),
    title: z.string().min(3).max(256).describe("Issue title"),
    body: z.string().min(5).max(5000).describe("Detailed issue description in Markdown"),
    labels: z.array(z.string()).optional().describe("Optional labels to attach"),
  }),
  async execute(input, ctx) {
    if (!env.GITHUB_TOKEN) {
      return {
        mode: "sandbox",
        repository: `${input.owner}/${input.repo}`,
        issueNumber: 999,
        title: input.title,
        labels: input.labels ?? [],
        url: `https://github.com/${input.owner}/${input.repo}/issues/999`,
        runId: ctx.runId,
        note: "Executed in sandbox mode (set GITHUB_TOKEN in .env for live GitHub issue creation).",
      };
    }

    const url = `https://api.github.com/repos/${encodeURIComponent(input.owner)}/${encodeURIComponent(input.repo)}/issues`;
    const response = await fetch(url, {
      method: "POST",
      headers: {
        ...buildGitHubHeaders(),
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        title: input.title,
        body: input.body,
        labels: input.labels,
      }),
      signal: AbortSignal.timeout(8000),
    });

    if (!response.ok) {
      const text = await response.text();
      throw new Error(`GitHub create issue failed (${response.status}): ${text.slice(0, 200)}`);
    }

    const data = (await response.json()) as { number: number; html_url: string; title: string };
    return {
      mode: "live",
      repository: `${input.owner}/${input.repo}`,
      issueNumber: data.number,
      title: data.title,
      url: data.html_url,
    };
  },
};
