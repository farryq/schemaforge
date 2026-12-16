import { fixSchema } from "./fixer.js";
import type { CanonicalTool, JsonObject, ToolFormat } from "./types.js";

function isObj(v: unknown): v is JsonObject {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

export function extractCanonicalTools(input: unknown, from: ToolFormat): CanonicalTool[] {
  const rawList: unknown[] = Array.isArray(input)
    ? input
    : isObj(input) && Array.isArray(input.tools)
      ? input.tools
      : [input];

  const tools: CanonicalTool[] = [];

  for (const item of rawList) {
    if (!isObj(item)) continue;
    if (from === "openai") {
      const fn = isObj(item.function) ? item.function : item;
      const name = String(fn.name ?? "unnamed_tool");
      const description = String(fn.description ?? "");
      const parameters = isObj(fn.parameters) ? fn.parameters : { type: "object", properties: {} };
      tools.push({ name, description, parameters });
    } else if (from === "anthropic") {
      const name = String(item.name ?? "unnamed_tool");
      const description = String(item.description ?? "");
      const parameters = isObj(item.input_schema) ? item.input_schema : { type: "object", properties: {} };
      tools.push({ name, description, parameters });
    } else if (from === "mcp") {
      const name = String(item.name ?? "unnamed_tool");
      const description = String(item.description ?? "");
      const parameters = isObj(item.inputSchema) ? item.inputSchema : { type: "object", properties: {} };
      tools.push({ name, description, parameters });
    } else if (from === "gemini") {
      const name = String(item.name ?? "unnamed_tool");
      const description = String(item.description ?? "");
      const parameters = isObj(item.parameters) ? item.parameters : { type: "object", properties: {} };
      tools.push({ name, description, parameters });
    }
  }

  return tools;
}

export function convertTools(
  input: unknown,
  from: ToolFormat,
  to: ToolFormat,
  options: { strict?: boolean; preserveHints?: boolean } = {}
): JsonObject[] {
  const strict = options.strict ?? true;
  const preserveHints = options.preserveHints ?? true;
  const canonical = extractCanonicalTools(input, from);

  return canonical.map((t) => {
    if (to === "openai") {
      const fixed = strict
        ? fixSchema(t.parameters, "openai-strict", { preserveHints }).schema
        : t.parameters;
      return {
        type: "function",
        function: {
          name: t.name,
          description: t.description,
          ...(strict ? { strict: true } : {}),
          parameters: fixed,
        },
      };
    }
    if (to === "anthropic") {
      const fixed = fixSchema(t.parameters, "anthropic", { preserveHints }).schema;
      return {
        name: t.name,
        description: t.description,
        input_schema: fixed,
      };
    }
    if (to === "gemini") {
      const fixed = fixSchema(t.parameters, "gemini", { preserveHints }).schema;
      return {
        name: t.name,
        description: t.description,
        parameters: fixed,
      };
    }
    // mcp
    return {
      name: t.name,
      description: t.description,
      inputSchema: t.parameters,
    };
  });
}
