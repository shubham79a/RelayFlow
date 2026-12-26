import { z } from "zod";
import { docsSearchRunbookTool } from "./docs.tools.js";
import {
  githubCreateIssueTool, githubGetIssuesTool,
  githubPostCommentTool,
} from "./github.tools.js";
import { slackPostMessageTool } from "./slack.tools.js";
import {
  SerializedToolDescriptor, ToolDefinition,
  ToolExecutionContext, zodObjectToJsonSchema,
} from "./tool.types.js";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyToolDefinition = ToolDefinition<any>;

export class ToolRegistry {
  private readonly tools = new Map<string, AnyToolDefinition>();

  register(tool: AnyToolDefinition): void {
    if (this.tools.has(tool.name)) {
      throw new Error(`Duplicate tool registration: ${tool.name}`);
    }
    this.tools.set(tool.name, tool);
  }

  has(name: string): boolean {
    return this.tools.has(name);
  }

  getOrThrow(name: string): AnyToolDefinition {
    const tool = this.tools.get(name);
    if (!tool) {
      throw new Error(`Unknown tool "${name}". Available tools: ${Array.from(this.tools.keys()).join(", ")}`);
    }
    return tool;
  }

  listDescriptors(): SerializedToolDescriptor[] {
    return Array.from(this.tools.values()).map((tool) => ({
      name: tool.name,
      description: tool.description,
      riskLevel: tool.riskLevel,
      parameters: zodObjectToJsonSchema(tool.inputSchema),
    }));
  }

  /**
   * Strictly validates arguments against the tool's Zod schema.
   * Used both when the LLM proposes a tool call AND when a human edits an approval payload.
   */
  validateInput(toolName: string, rawInput: unknown): Record<string, unknown> {
    const tool = this.getOrThrow(toolName);
    const parsed = tool.inputSchema.safeParse(rawInput);
    if (!parsed.success) {
      const issues = parsed.error.issues
        .map((i: z.ZodIssue) => `${i.path.join(".") || "root"}: ${i.message}`)
        .join("; ");
      throw new Error(`Invalid arguments for tool "${toolName}": ${issues}`);
    }
    return parsed.data as Record<string, unknown>;
  }

  async executeTool(
    toolName: string,
    rawInput: unknown,
    ctx: ToolExecutionContext
  ): Promise<Record<string, unknown>> {
    const tool = this.getOrThrow(toolName);
    const validatedInput = this.validateInput(toolName, rawInput);
    return tool.execute(validatedInput, ctx);
  }
}

export const toolRegistry = new ToolRegistry();

toolRegistry.register(githubGetIssuesTool);
toolRegistry.register(githubPostCommentTool);
toolRegistry.register(githubCreateIssueTool);
toolRegistry.register(docsSearchRunbookTool);
toolRegistry.register(slackPostMessageTool);
