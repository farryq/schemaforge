import fs from "node:fs";
import path from "node:path";
import { convertTools } from "./converter.js";
import { diffSchemas, type SchemaDiffReport } from "./diff.js";
import { fixSchema } from "./fixer.js";
import { extractSchemaFromTypeScript } from "./fromTs.js";
import { generateSample } from "./sample.js";
import type { CheckReport, JsonObject, ProviderTarget, ToolFormat } from "./types.js";
import { validateSchema } from "./validator.js";

function argVal(args: string[], flag: string): string | undefined {
  const i = args.indexOf(flag);
  return i >= 0 ? args[i + 1] : undefined;
}

function buildDemoSchema(): JsonObject {
  return {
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
      email: { type: "string", format: "email", description: "Customer contact email" },
      age: { type: "integer", minimum: 18, maximum: 120 },
      nickname: { type: ["string", "null"] },
      address: { $ref: "#/$defs/Address", description: "Shipping address" },
    },
    required: ["email"],
  };
}

function renderCheckReport(report: CheckReport): string {
  const status = report.valid ? "PASS" : "FAIL";
  const lines = [
    `schemaforge check (${report.target}) — ${status} | ${report.errorCount} error(s), ${report.warningCount} warning(s) | ${report.propertyCount} props, depth ${report.maxDepth}`,
  ];
  if (report.findings.length === 0) {
    lines.push("  ✓ Schema is strictly compatible.");
    return lines.join("\n");
  }
  lines.push("");
  for (const f of report.findings) {
    lines.push(`  [${f.severity.toUpperCase().padEnd(7)}] [${f.target}] ${f.rule} (${f.path}) — ${f.message}`);
    lines.push(`            Fix: ${f.fix}`);
  }
  return lines.join("\n");
}

function renderDiffReport(report: SchemaDiffReport): string {
  const status = report.compatible ? "COMPATIBLE" : "BREAKING";
  const lines = [
    `schemaforge diff — ${status} | ${report.breakingCount} breaking, ${report.nonBreakingCount} non-breaking`,
  ];
  if (report.changes.length === 0) {
    lines.push("  ✓ No schema differences detected.");
    return lines.join("\n");
  }
  lines.push("");
  for (const c of report.changes) {
    lines.push(`  [${c.severity.toUpperCase().padEnd(12)}] ${c.kind} (${c.path}) — ${c.message}`);
  }
  return lines.join("\n");
}

function renderCheckMarkdown(report: CheckReport): string {
  const status = report.valid ? "PASS" : "FAIL";
  const lines = [
    `### 🧬 schemaforge Check (\`${report.target}\`) — **${status}**`,
    "",
    `Errors: **${report.errorCount}** · Warnings: **${report.warningCount}** · Props: ${report.propertyCount} · Max depth: ${report.maxDepth}`,
    "",
  ];
  if (report.findings.length === 0) {
    lines.push("Schema is strictly compatible.");
    return lines.join("\n");
  }
  lines.push("| Severity | Target | Rule | Path | Message |", "| :---: | :--- | :--- | :--- | :--- |");
  for (const f of report.findings) {
    lines.push(`| \`${f.severity.toUpperCase()}\` | \`${f.target}\` | \`${f.rule}\` | \`${f.path}\` | ${f.message} |`);
  }
  return lines.join("\n");
}

function renderDiffMarkdown(report: SchemaDiffReport): string {
  const status = report.compatible ? "COMPATIBLE" : "BREAKING";
  const lines = [
    `### 🧬 schemaforge Diff — **${status}**`,
    "",
    `Breaking: **${report.breakingCount}** · Non-breaking: **${report.nonBreakingCount}**`,
    "",
  ];
  if (report.changes.length === 0) {
    lines.push("No schema differences detected.");
    return lines.join("\n");
  }
  lines.push("| Severity | Kind | Path | Change |", "| :---: | :--- | :--- | :--- |");
  for (const c of report.changes) {
    lines.push(`| \`${c.severity.toUpperCase()}\` | \`${c.kind}\` | \`${c.path}\` | ${c.message} |`);
  }
  return lines.join("\n");
}

function writeOutOrPrint(content: string, outPath?: string): void {
  if (outPath) {
    const dest = path.resolve(outPath);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, content + "\n", "utf8");
    console.log(`Wrote output to ${outPath}`);
  } else {
    console.log(content);
  }
}

function main(): void {
  const args = process.argv.slice(2);
  if (args.length === 0 || args.includes("-h") || args.includes("--help")) {
    console.log(`schemaforge v0.3.0 — JSON Schema strict-mode linter, auto-fixer, diff, TS extractor & LLM tool converter

Usage:
  schemaforge check <schema.json> [--target openai-strict|anthropic|gemini|all] [--markdown] [--json] [--ci]
  schemaforge fix <schema.json> --target openai-strict|anthropic|gemini [--no-hints] [--out fixed.json]
  schemaforge diff <old.json> <new.json> [--markdown] [--json] [--ci]
  schemaforge from-ts <types.ts> [--type InterfaceName] [--target openai-strict|anthropic|gemini] [--out schema.json]
  schemaforge convert <tools.json> --from mcp|openai|anthropic|gemini --to openai|anthropic|gemini|mcp [--no-strict] [--out converted.json]
  schemaforge sample <schema.json> [--out sample.json]
  schemaforge --demo [--markdown] [--json]`);
    return;
  }

  const isJson = args.includes("--json");
  const isMarkdown = args.includes("--markdown");
  const isCi = args.includes("--ci");
  const outPath = argVal(args, "--out") ?? argVal(args, "--output");

  if (args.includes("--demo")) {
    const demo = buildDemoSchema();
    const before = validateSchema(demo, "all");
    const fixedOai = fixSchema(demo, "openai-strict");
    const afterOai = validateSchema(fixedOai.schema, "openai-strict");
    if (isJson) {
      writeOutOrPrint(JSON.stringify({ before, fixedOpenAI: fixedOai, afterOpenAI: afterOai }, null, 2), outPath);
    } else if (isMarkdown) {
      console.log(renderCheckMarkdown(before));
    } else {
      console.log(renderCheckReport(before));
      console.log("");
      console.log(`Auto-fix (openai-strict): ${fixedOai.changes.length} change(s), ${fixedOai.preservedHints} constraint hint(s) preserved in descriptions.`);
      console.log(renderCheckReport(afterOai));
    }
    return;
  }

  const cmd = args[0];
  const flagsWithValues = new Set(["--target", "--from", "--to", "--out", "--output", "--type"]);
  const rest = args.slice(1);
  const positionals = rest.filter((a, i) => !a.startsWith("-") && !flagsWithValues.has(rest[i - 1] ?? ""));

  if (cmd === "diff") {
    if (positionals.length < 2) {
      console.error("Error: provide <old.json> <new.json> for `schemaforge diff`");
      process.exitCode = 2;
      return;
    }
    const oldSchema = JSON.parse(fs.readFileSync(path.resolve(positionals[0]), "utf8")) as JsonObject;
    const newSchema = JSON.parse(fs.readFileSync(path.resolve(positionals[1]), "utf8")) as JsonObject;
    const report = diffSchemas(oldSchema, newSchema);
    writeOutOrPrint(
      isJson ? JSON.stringify(report, null, 2) : isMarkdown ? renderDiffMarkdown(report) : renderDiffReport(report),
      outPath
    );
    if (isCi && !report.compatible) {
      process.exitCode = 1;
    }
    return;
  }

  if (cmd === "from-ts") {
    if (positionals.length < 1) {
      console.error("Error: provide <types.ts> for `schemaforge from-ts`");
      process.exitCode = 2;
      return;
    }
    const source = fs.readFileSync(path.resolve(positionals[0]), "utf8");
    const typeName = argVal(rest, "--type");
    const target = argVal(rest, "--target") as ProviderTarget | undefined;
    let schema = extractSchemaFromTypeScript(source, typeName);
    if (target) {
      schema = fixSchema(schema, target).schema;
    }
    writeOutOrPrint(JSON.stringify(schema, null, 2), outPath);
    return;
  }

  const fileArg = positionals[0];
  if (!fileArg) {
    console.error(`Error: provide an input JSON file for \`schemaforge ${cmd}\``);
    process.exitCode = 2;
    return;
  }

  const parsed = JSON.parse(fs.readFileSync(path.resolve(fileArg), "utf8")) as unknown;

  if (cmd === "check") {
    const target = (argVal(rest, "--target") ?? "all") as ProviderTarget | "all";
    const report = validateSchema(parsed as JsonObject, target);
    writeOutOrPrint(
      isJson ? JSON.stringify(report, null, 2) : isMarkdown ? renderCheckMarkdown(report) : renderCheckReport(report),
      outPath
    );
    if (isCi && !report.valid) {
      process.exitCode = 1;
    }
    return;
  }

  if (cmd === "fix") {
    const target = (argVal(rest, "--target") ?? "openai-strict") as ProviderTarget;
    const preserveHints = !rest.includes("--no-hints");
    const result = fixSchema(parsed as JsonObject, target, { preserveHints });
    writeOutOrPrint(JSON.stringify(result.schema, null, 2), outPath);
    return;
  }

  if (cmd === "convert") {
    const from = (argVal(rest, "--from") ?? "mcp") as ToolFormat;
    const to = (argVal(rest, "--to") ?? "openai") as ToolFormat;
    const strict = !rest.includes("--no-strict");
    const converted = convertTools(parsed, from, to, { strict });
    writeOutOrPrint(JSON.stringify(converted, null, 2), outPath);
    return;
  }

  if (cmd === "sample") {
    const sample = generateSample(parsed as JsonObject);
    writeOutOrPrint(JSON.stringify(sample, null, 2), outPath);
    return;
  }

  console.error(`Unknown command: ${cmd}. Run \`schemaforge --help\` for usage.`);
  process.exitCode = 2;
}

main();
