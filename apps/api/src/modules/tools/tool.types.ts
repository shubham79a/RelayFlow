import { z } from "zod";

export type ToolRiskLevel = "READ" | "WRITE";

export interface ToolExecutionContext {
  runId: string;
  workspaceId: string;
  stepId?: string;
  idempotencyKey?: string;
}

export interface JsonSchemaProperty {
  type: string;
  description?: string;
  enum?: string[];
  items?: JsonSchemaProperty;
}

export interface ToolJsonSchema {
  type: "object";
  properties: Record<string, JsonSchemaProperty>;
  required: string[];
}

export interface ToolDefinition<TInput extends z.ZodRawShape = z.ZodRawShape> {
  name: string;
  description: string;
  riskLevel: ToolRiskLevel;
  inputSchema: z.ZodObject<TInput>;
  execute: (
    input: z.infer<z.ZodObject<TInput>>,
    ctx: ToolExecutionContext
  ) => Promise<Record<string, unknown>>;
}

export interface SerializedToolDescriptor {
  name: string;
  description: string;
  riskLevel: ToolRiskLevel;
  parameters: ToolJsonSchema;
}

function unwrapZodType(schema: z.ZodTypeAny): {
  inner: z.ZodTypeAny;
  isOptional: boolean;
  description?: string;
} {
  let current: z.ZodTypeAny = schema;
  let isOptional = false;
  let description = current.description;

  while (
    current instanceof z.ZodOptional ||
    current instanceof z.ZodDefault ||
    current instanceof z.ZodNullable
  ) {
    if (current instanceof z.ZodOptional || current instanceof z.ZodDefault) {
      isOptional = true;
    }
    description = description ?? current._def.innerType.description;
    current = current._def.innerType;
  }

  return { inner: current, isOptional, description: description ?? current.description };
}

function zodFieldToJsonSchema(schema: z.ZodTypeAny): {
  prop: JsonSchemaProperty;
  isOptional: boolean;
} {
  const { inner, isOptional, description } = unwrapZodType(schema);

  if (inner instanceof z.ZodString) {
    return { prop: { type: "string", ...(description ? { description } : {}) }, isOptional };
  }
  if (inner instanceof z.ZodNumber) {
    return { prop: { type: "number", ...(description ? { description } : {}) }, isOptional };
  }
  if (inner instanceof z.ZodBoolean) {
    return { prop: { type: "boolean", ...(description ? { description } : {}) }, isOptional };
  }
  if (inner instanceof z.ZodEnum) {
    return {
      prop: {
        type: "string",
        enum: inner._def.values as string[],
        ...(description ? { description } : {}),
      },
      isOptional,
    };
  }
  if (inner instanceof z.ZodArray) {
    const item = zodFieldToJsonSchema(inner._def.type);
    return {
      prop: {
        type: "array",
        items: item.prop,
        ...(description ? { description } : {}),
      },
      isOptional,
    };
  }

  return { prop: { type: "string", ...(description ? { description } : {}) }, isOptional };
}

export function zodObjectToJsonSchema(schema: z.ZodObject<z.ZodRawShape>): ToolJsonSchema {
  const shape = schema.shape;
  const properties: Record<string, JsonSchemaProperty> = {};
  const required: string[] = [];

  for (const [key, fieldSchema] of Object.entries(shape)) {
    const { prop, isOptional } = zodFieldToJsonSchema(fieldSchema);
    properties[key] = prop;
    if (!isOptional) {
      required.push(key);
    }
  }

  return {
    type: "object",
    properties,
    required,
  };
}
