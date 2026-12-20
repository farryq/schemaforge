# schemaforge

[![npm version](https://img.shields.io/npm/v/@farryq/schemaforge.svg)](https://www.npmjs.com/package/@farryq/schemaforge)
[![CI](https://github.com/farryq/schemaforge/actions/workflows/ci.yml/badge.svg)](https://github.com/farryq/schemaforge/actions)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

Zero-dependency JSON Schema strict-mode linter, auto-fixer, cross-provider LLM tool converter (OpenAI Structured Outputs, Anthropic Tool Use, Gemini `responseSchema`, MCP), and deterministic sample generator — eliminate HTTP 400 schema rejections in CI before shipping agents to production.

## Why schemaforge?

Standard JSON Schema / Zod-generated schemas frequently fail with cryptic `400 Bad Request` errors across LLM providers:
- **OpenAI Structured Outputs (`strict: true`)** requires `additionalProperties: false` on every object, every property listed in `required` (with optional fields widened to nullable), no sibling keywords beside `$ref`, and rejects keywords like `format`, `minLength`, `minimum`, `pattern`, and `oneOf`.
- **Gemini `responseSchema`** rejects JSON Schema type arrays (`["string", "null"]`), `$ref` / `$defs`, `const`, and `additionalProperties`.
- **Anthropic Tool Use** rejects top-level `oneOf`/`anyOf`/`allOf` and non-object roots.

`schemaforge` catches every incompatibility with exact JSON Pointer paths (`#/properties/address`), auto-fixes schemas while **preserving stripped constraints in `description`** (`[Constraints: format="email", minimum=18]`), and converts tool arrays cleanly across **MCP ↔ OpenAI ↔ Anthropic ↔ Gemini**.

## Quick Start

```bash
# Lint a schema against OpenAI strict mode, Anthropic, and Gemini
npx @farryq/schemaforge check schema.json --target all --ci

# Auto-fix for OpenAI Structured Outputs (strict: true) while preserving constraint hints
npx @farryq/schemaforge fix schema.json --target openai-strict --out schema.openai.json

# Auto-fix for Gemini responseSchema (inlines $ref, converts type arrays to nullable: true)
npx @farryq/schemaforge fix schema.json --target gemini --out schema.gemini.json

# Convert MCP tools/list JSON into OpenAI strict function tools
npx @farryq/schemaforge convert mcp-tools.json --from mcp --to openai --out openai-tools.json

# Extract JSON Schema directly from a TypeScript interface & harden for OpenAI strict mode
npx @farryq/schemaforge from-ts src/types.ts --type SearchArgs --target openai-strict --out search.schema.json

# Diff two schema versions in CI to block breaking tool parameter changes
npx @farryq/schemaforge diff tool.v1.json tool.v2.json --ci

# Generate a deterministic valid mock payload for unit tests
npx @farryq/schemaforge sample schema.json

# Run built-in demo
npx @farryq/schemaforge --demo
```

## Programmatic API

```ts
import { validateSchema, fixSchema, convertTools, generateSample } from "@farryq/schemaforge";

const report = validateSchema(mySchema, "openai-strict");
const { schema, changes, preservedHints } = fixSchema(mySchema, "openai-strict");
const openaiTools = convertTools(mcpToolsJson, "mcp", "openai", { strict: true });
const mockPayload = generateSample(mySchema);
```

## GitHub Actions

```yaml
- uses: farryq/schemaforge@v0.4.0
  with:
    schema: schema.json
    target: all
    markdown-summary: "true"
```

## License

MIT © farryq
