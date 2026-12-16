import { describe, expect, it } from "vitest";
import { convertTools, fixSchema, generateSample, validateSchema, type JsonObject } from "../src/index.js";

const SAMPLE_ZOD_LIKE_SCHEMA: JsonObject = {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  type: "object",
  $defs: {
    Address: {
      type: "object",
      properties: {
        city: { type: "string", minLength: 2 },
        zip: { type: "string", pattern: "^[0-9]{5}$" },
      },
      required: ["city"],
    },
  },
  properties: {
    email: { type: "string", format: "email", description: "Contact email" },
    age: { type: "integer", minimum: 18, maximum: 120 },
    nickname: { type: ["string", "null"] },
    address: { $ref: "#/$defs/Address", description: "Mailing address" },
  },
  required: ["email"],
};

describe("schemaforge v0.1.0", () => {
  it("flags OpenAI strict-mode & Gemini incompatibilities accurately", () => {
    const oaiReport = validateSchema(SAMPLE_ZOD_LIKE_SCHEMA, "openai-strict");
    expect(oaiReport.valid).toBe(false);
    expect(oaiReport.findings.some((f) => f.rule === "SF-OAI-002")).toBe(true); // missing additionalProperties: false
    expect(oaiReport.findings.some((f) => f.rule === "SF-OAI-003")).toBe(true); // optional props missing from required
    expect(oaiReport.findings.some((f) => f.rule === "SF-OAI-004")).toBe(true); // format/minimum/pattern
    expect(oaiReport.findings.some((f) => f.rule === "SF-OAI-005")).toBe(true); // $ref with sibling description

    const gemReport = validateSchema(SAMPLE_ZOD_LIKE_SCHEMA, "gemini");
    expect(gemReport.valid).toBe(false);
    expect(gemReport.findings.some((f) => f.rule === "SF-GEM-001")).toBe(true); // type array
    expect(gemReport.findings.some((f) => f.rule === "SF-GEM-002")).toBe(true); // $ref/$defs
  });

  it("auto-fixes schemas for OpenAI strict mode and preserves stripped constraints in descriptions", () => {
    const fixed = fixSchema(SAMPLE_ZOD_LIKE_SCHEMA, "openai-strict", { preserveHints: true });
    expect(fixed.preservedHints).toBeGreaterThanOrEqual(4);

    // Must now pass OpenAI strict validation with 0 errors
    const recheck = validateSchema(fixed.schema, "openai-strict");
    expect(recheck.valid).toBe(true);
    expect(recheck.errorCount).toBe(0);

    const props = fixed.schema.properties as Record<string, JsonObject>;
    expect(fixed.schema.additionalProperties).toBe(false);
    expect(fixed.schema.required).toEqual(["email", "age", "nickname", "address"]);
    expect(String(props.email.description)).toContain('format="email"');
    expect(props.age.type).toEqual(["integer", "null"]);
  });

  it("auto-fixes schemas for Gemini OpenAPI 3.0 subset with 0 errors", () => {
    const fixed = fixSchema(SAMPLE_ZOD_LIKE_SCHEMA, "gemini");
    const recheck = validateSchema(fixed.schema, "gemini");
    expect(recheck.valid).toBe(true);
    expect(recheck.errorCount).toBe(0);

    const props = fixed.schema.properties as Record<string, JsonObject>;
    expect(props.nickname.type).toBe("string");
    expect(props.nickname.nullable).toBe(true);
    expect(fixed.schema.$defs).toBeUndefined();
  });

  it("converts MCP tool definitions to OpenAI strict, Anthropic, and Gemini formats", () => {
    const mcpTools = {
      tools: [
        {
          name: "create_ticket",
          description: "Create a support ticket",
          inputSchema: {
            type: "object",
            properties: {
              title: { type: "string", minLength: 3 },
              priority: { type: "string", enum: ["low", "high"] },
            },
            required: ["title"],
          },
        },
      ],
    };

    const openai = convertTools(mcpTools, "mcp", "openai", { strict: true });
    expect(openai).toHaveLength(1);
    const fn = openai[0].function as JsonObject;
    expect(fn.strict).toBe(true);
    expect(validateSchema(fn.parameters as JsonObject, "openai-strict").valid).toBe(true);

    const anthropic = convertTools(mcpTools, "mcp", "anthropic");
    expect(anthropic[0].name).toBe("create_ticket");
    expect(validateSchema(anthropic[0].input_schema as JsonObject, "anthropic").valid).toBe(true);

    const gemini = convertTools(mcpTools, "mcp", "gemini");
    expect(validateSchema(gemini[0].parameters as JsonObject, "gemini").valid).toBe(true);
  });

  it("generates deterministic mock JSON instances from schemas", () => {
    const sample = generateSample(SAMPLE_ZOD_LIKE_SCHEMA) as JsonObject;
    expect(sample.email).toBe("dev@example.com");
    expect(sample.age).toBe(18);
    expect(sample.nickname).toBe("example");
  });
});
