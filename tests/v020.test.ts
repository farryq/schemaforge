import { describe, expect, it } from "vitest";
import { diffSchemas, extractSchemaFromTypeScript, fixSchema, validateSchema, type JsonObject } from "../src/index.js";

describe("schemaforge v0.2.0 — breaking schema diff & TypeScript extractor", () => {
  it("detects breaking vs non-breaking changes between tool schema versions", () => {
    const v1: JsonObject = {
      type: "object",
      properties: {
        query: { type: "string" },
        limit: { type: ["integer", "null"] },
        mode: { type: "string", enum: ["fast", "deep", "hybrid"] },
        legacyFlag: { type: "boolean" },
      },
      required: ["query"],
    };

    const v2: JsonObject = {
      type: "object",
      additionalProperties: false,
      properties: {
        query: { type: "string" },
        limit: { type: "integer" }, // narrowed (removed null) -> breaking
        mode: { type: "string", enum: ["fast", "deep", "ultra"] }, // removed "hybrid" -> breaking, added "ultra" -> non-breaking
        locale: { type: "string" }, // added -> non-breaking
      },
      required: ["query", "limit"], // limit became required -> breaking
    };

    const diff = diffSchemas(v1, v2);
    expect(diff.compatible).toBe(false);
    expect(diff.changes.some((c) => c.kind === "property-removed" && c.path.endsWith("/legacyFlag"))).toBe(true);
    expect(diff.changes.some((c) => c.kind === "required-added" && c.path.endsWith("/limit"))).toBe(true);
    expect(diff.changes.some((c) => c.kind === "type-changed" && c.severity === "breaking")).toBe(true);
    expect(diff.changes.some((c) => c.kind === "enum-value-removed" && c.message.includes("hybrid"))).toBe(true);
    expect(diff.changes.some((c) => c.kind === "additional-properties-tightened")).toBe(true);
    expect(diff.changes.some((c) => c.kind === "property-added" && c.severity === "non-breaking")).toBe(true);
  });

  it("extracts JSON Schema from TypeScript interfaces with JSDoc, unions, arrays, optionals & compiles to OpenAI strict", () => {
    const tsSource = `
      export interface SearchTicketArgs {
        /** Full-text query string */
        query: string;
        /** Priority filter */
        priority?: "low" | "medium" | "high";
        tags: string[];
        assigneeId: string | null;
        filters?: {
          openOnly: boolean;
          limit?: number;
        };
      }
    `;

    const extracted = extractSchemaFromTypeScript(tsSource, "SearchTicketArgs");
    expect(extracted.title).toBe("SearchTicketArgs");
    expect(extracted.required).toEqual(["query", "tags", "assigneeId"]);
    const props = extracted.properties as Record<string, JsonObject>;
    expect(props.query.description).toBe("Full-text query string");
    expect(props.priority.enum).toEqual(["low", "medium", "high"]);
    expect(props.tags).toEqual({ type: "array", items: { type: "string" } });
    expect(props.assigneeId.type).toEqual(["string", "null"]);

    // Pipe straight into OpenAI strict fixer and validate 0 errors
    const strict = fixSchema(extracted, "openai-strict").schema;
    expect(validateSchema(strict, "openai-strict").valid).toBe(true);
  });
});
