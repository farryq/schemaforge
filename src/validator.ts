import type { CheckReport, JsonObject, ProviderTarget, SchemaFinding } from "./types.js";

export const OPENAI_UNSUPPORTED_KEYWORDS = new Set([
  "oneOf",
  "not",
  "patternProperties",
  "minProperties",
  "maxProperties",
  "minLength",
  "maxLength",
  "pattern",
  "format",
  "minimum",
  "maximum",
  "exclusiveMinimum",
  "exclusiveMaximum",
  "multipleOf",
  "uniqueItems",
  "minItems",
  "maxItems",
  "default",
  "examples",
  "$schema",
  "$id",
  "if",
  "then",
  "else",
  "dependentRequired",
  "dependentSchemas",
  "propertyNames",
  "unevaluatedProperties",
]);

export const GEMINI_UNSUPPORTED_KEYWORDS = new Set([
  "$schema",
  "$id",
  "additionalProperties",
  "const",
  "patternProperties",
  "oneOf",
  "allOf",
  "not",
  "dependentRequired",
  "examples",
  "default",
  "minProperties",
  "maxProperties",
  "uniqueItems",
  "exclusiveMinimum",
  "exclusiveMaximum",
]);

function isObj(v: unknown): v is JsonObject {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function isObjectNode(node: JsonObject): boolean {
  if (node.type === "object") return true;
  if (Array.isArray(node.type) && node.type.includes("object")) return true;
  if (isObj(node.properties)) return true;
  return false;
}

export function validateSchema(schema: JsonObject, target: ProviderTarget | "all" = "all"): CheckReport {
  const targets: ProviderTarget[] =
    target === "all" ? ["openai-strict", "anthropic", "gemini"] : [target];

  const findings: SchemaFinding[] = [];
  let propertyCount = 0;
  let maxDepth = 0;

  // Root-level checks
  for (const t of targets) {
    if (t === "openai-strict") {
      if (schema.type !== "object") {
        findings.push({
          target: t,
          rule: "SF-OAI-001",
          severity: "error",
          path: "#",
          message: `OpenAI Structured Outputs root schema must have type "object" (got ${JSON.stringify(schema.type)}).`,
          fix: 'Wrap the schema in a root { "type": "object", "properties": { ... }, "required": [...], "additionalProperties": false }.',
        });
      }
      if ("anyOf" in schema || "oneOf" in schema) {
        findings.push({
          target: t,
          rule: "SF-OAI-001",
          severity: "error",
          path: "#",
          message: "OpenAI Structured Outputs root schema cannot use top-level anyOf/oneOf.",
          fix: "Move union branches inside a named property of a root object.",
        });
      }
    }
    if (t === "anthropic") {
      if (schema.type !== "object") {
        findings.push({
          target: t,
          rule: "SF-ANT-001",
          severity: "error",
          path: "#",
          message: `Anthropic input_schema root must have type "object" (got ${JSON.stringify(schema.type)}).`,
          fix: 'Set root "type": "object".',
        });
      }
      if ("oneOf" in schema || "anyOf" in schema || "allOf" in schema) {
        findings.push({
          target: t,
          rule: "SF-ANT-002",
          severity: "error",
          path: "#",
          message: "Anthropic tool input_schema rejects top-level oneOf/anyOf/allOf.",
          fix: "Nest union schemas under a property inside the root object.",
        });
      }
    }
  }

  function walk(node: JsonObject, ptr: string, depth: number): void {
    if (depth > maxDepth) maxDepth = depth;

    for (const t of targets) {
      if (t === "openai-strict") {
        if (isObjectNode(node)) {
          if (node.additionalProperties !== false) {
            findings.push({
              target: t,
              rule: "SF-OAI-002",
              severity: "error",
              path: ptr,
              message: `Object at ${ptr} is missing "additionalProperties": false (required by OpenAI strict mode).`,
              fix: 'Set "additionalProperties": false on this object.',
            });
          }
          if (isObj(node.properties)) {
            const propKeys = Object.keys(node.properties);
            const reqSet = new Set(Array.isArray(node.required) ? node.required.map(String) : []);
            const missingReq = propKeys.filter((k) => !reqSet.has(k));
            if (missingReq.length > 0) {
              findings.push({
                target: t,
                rule: "SF-OAI-003",
                severity: "error",
                path: ptr,
                message: `Object at ${ptr} has optional properties not listed in "required": ${missingReq.join(", ")}.`,
                fix: "Add all properties to \"required\" and widen optional fields to nullable (e.g. [\"string\", \"null\"]).",
              });
            }
          }
        }

        for (const key of Object.keys(node)) {
          if (OPENAI_UNSUPPORTED_KEYWORDS.has(key)) {
            findings.push({
              target: t,
              rule: "SF-OAI-004",
              severity: "error",
              path: `${ptr}/${key}`,
              message: `Keyword "${key}" is unsupported in OpenAI Structured Outputs strict mode.`,
              fix: `Remove "${key}" (and optionally fold its constraint into "description").`,
            });
          }
        }

        if (typeof node.$ref === "string" && Object.keys(node).length > 1) {
          findings.push({
            target: t,
            rule: "SF-OAI-005",
            severity: "error",
            path: ptr,
            message: `$ref at ${ptr} has sibling keywords (${Object.keys(node).filter((k) => k !== "$ref").join(", ")}), which OpenAI strict mode rejects.`,
            fix: "Inline the $ref target or remove sibling keywords.",
          });
        }
      }

      if (t === "gemini") {
        if (Array.isArray(node.type)) {
          findings.push({
            target: t,
            rule: "SF-GEM-001",
            severity: "error",
            path: `${ptr}/type`,
            message: `Gemini responseSchema does not support type arrays (${JSON.stringify(node.type)}).`,
            fix: 'Use a single scalar "type" with "nullable": true instead.',
          });
        }
        if (typeof node.$ref === "string" || "$defs" in node || "definitions" in node) {
          findings.push({
            target: t,
            rule: "SF-GEM-002",
            severity: "error",
            path: ptr,
            message: `Gemini OpenAPI 3.0 schema subset does not support $ref / $defs / definitions at ${ptr}.`,
            fix: "Inline all local $ref definitions.",
          });
        }
        for (const key of Object.keys(node)) {
          if (GEMINI_UNSUPPORTED_KEYWORDS.has(key)) {
            findings.push({
              target: t,
              rule: "SF-GEM-003",
              severity: "error",
              path: `${ptr}/${key}`,
              message: `Keyword "${key}" is rejected by Gemini responseSchema / Function Declarations.`,
              fix: `Remove "${key}" (for "const", convert to single-value "enum").`,
            });
          }
        }
      }

      if (t === "anthropic") {
        if ("$schema" in node && ptr === "#") {
          findings.push({
            target: t,
            rule: "SF-ANT-003",
            severity: "warning",
            path: `${ptr}/$schema`,
            message: "Redundant $schema metadata in Anthropic tool input_schema wastes tool prompt tokens.",
            fix: "Strip $schema before sending tool definitions.",
          });
        }
      }
    }

    // Recurse into children
    if (isObj(node.properties)) {
      const entries = Object.entries(node.properties);
      propertyCount += entries.length;
      for (const [k, child] of entries) {
        if (isObj(child)) {
          walk(child, `${ptr}/properties/${k}`, depth + 1);
        }
      }
    }
    if (isObj(node.items)) {
      walk(node.items, `${ptr}/items`, depth + 1);
    }
    for (const branchKey of ["anyOf", "oneOf", "allOf"] as const) {
      const branches = node[branchKey];
      if (Array.isArray(branches)) {
        branches.forEach((b, idx) => {
          if (isObj(b)) walk(b, `${ptr}/${branchKey}/${idx}`, depth + 1);
        });
      }
    }
    for (const defKey of ["$defs", "definitions"] as const) {
      const defs = node[defKey];
      if (isObj(defs)) {
        for (const [k, defNode] of Object.entries(defs)) {
          if (isObj(defNode)) walk(defNode, `${ptr}/${defKey}/${k}`, depth + 1);
        }
      }
    }
  }

  walk(schema, "#", 0);

  if (targets.includes("openai-strict")) {
    if (maxDepth > 5) {
      findings.push({
        target: "openai-strict",
        rule: "SF-OAI-006",
        severity: "warning",
        path: "#",
        message: `Schema nesting depth is ${maxDepth}, exceeding OpenAI strict mode's recommended limit of 5.`,
        fix: "Flatten deeply nested objects.",
      });
    }
    if (propertyCount > 100) {
      findings.push({
        target: "openai-strict",
        rule: "SF-OAI-006",
        severity: "warning",
        path: "#",
        message: `Schema defines ${propertyCount} total properties, exceeding OpenAI strict mode's limit of 100.`,
        fix: "Split large schemas into smaller focused tools.",
      });
    }
  }

  const errorCount = findings.filter((f) => f.severity === "error").length;
  const warningCount = findings.filter((f) => f.severity === "warning").length;

  return {
    target,
    valid: errorCount === 0,
    errorCount,
    warningCount,
    propertyCount,
    maxDepth,
    findings,
  };
}
