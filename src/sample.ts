import type { JsonObject } from "./types.js";

function isObj(v: unknown): v is JsonObject {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

export function generateSample(schema: JsonObject, depth = 0): unknown {
  if (depth > 8) return null;

  if ("const" in schema) return schema.const;
  if (Array.isArray(schema.enum) && schema.enum.length > 0) return schema.enum[0];
  if ("default" in schema) return schema.default;

  if (Array.isArray(schema.anyOf) && schema.anyOf.length > 0) {
    const nonNull = schema.anyOf.find((b) => isObj(b) && b.type !== "null");
    const chosen = nonNull ?? schema.anyOf[0];
    if (isObj(chosen)) return generateSample(chosen, depth + 1);
  }
  if (Array.isArray(schema.oneOf) && schema.oneOf.length > 0) {
    const chosen = schema.oneOf[0];
    if (isObj(chosen)) return generateSample(chosen, depth + 1);
  }

  const rawType = Array.isArray(schema.type)
    ? schema.type.find((t) => t !== "null") ?? "null"
    : schema.type;

  switch (rawType) {
    case "object": {
      const out: JsonObject = {};
      if (isObj(schema.properties)) {
        for (const [k, v] of Object.entries(schema.properties)) {
          out[k] = isObj(v) ? generateSample(v, depth + 1) : null;
        }
      }
      return out;
    }
    case "array": {
      if (isObj(schema.items)) {
        return [generateSample(schema.items, depth + 1)];
      }
      return [];
    }
    case "integer": {
      const min = typeof schema.minimum === "number" ? Math.ceil(schema.minimum) : 1;
      return min;
    }
    case "number": {
      const min = typeof schema.minimum === "number" ? schema.minimum : 1.5;
      return min;
    }
    case "boolean":
      return true;
    case "null":
      return null;
    case "string":
    default: {
      const fmt = typeof schema.format === "string" ? schema.format : "";
      if (fmt === "email") return "dev@example.com";
      if (fmt === "uri" || fmt === "url") return "https://example.com";
      if (fmt === "date-time") return "2026-01-15T09:30:00Z";
      if (fmt === "date") return "2026-01-15";
      if (fmt === "uuid") return "550e8400-e29b-41d4-a716-446655440000";
      return "example";
    }
  }
}
