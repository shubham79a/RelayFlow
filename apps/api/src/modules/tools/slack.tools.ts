import { z } from "zod";
import { env } from "../../config/env.js";
import type { ToolDefinition } from "./tool.types.js";

export const slackPostMessageTool: ToolDefinition<{
  channel: z.ZodString;
  text: z.ZodString;
}> = {
  name: "slack_post_message",
  description:
    "Posts a message to a Slack channel. Side-effecting WRITE action requiring human approval.",
  riskLevel: "WRITE",
  inputSchema: z.object({
    channel: z
      .string()
      .min(2)
      .max(80)
      .describe("Target Slack channel name, e.g. #triage or #engineering"),
    text: z.string().min(3).max(3000).describe("Slack message content"),
  }),
  async execute(input, ctx) {
    if (!env.SLACK_WEBHOOK_URL) {
      return {
        mode: "sandbox",
        channel: input.channel,
        text: input.text,
        ts: `${Math.floor(Date.now() / 1000)}.000100`,
        runId: ctx.runId,
        note: "Executed in sandbox mode (set SLACK_WEBHOOK_URL in .env for live Slack webhooks).",
      };
    }

    const response = await fetch(env.SLACK_WEBHOOK_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        text: `[${input.channel}] ${input.text}`,
      }),
      signal: AbortSignal.timeout(8000),
    });

    if (!response.ok) {
      const errText = await response.text();
      throw new Error(`Slack webhook failed (${response.status}): ${errText.slice(0, 200)}`);
    }

    return {
      mode: "live",
      channel: input.channel,
      text: input.text,
      delivered: true,
    };
  },
};
