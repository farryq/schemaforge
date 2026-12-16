export type JsonObject = Record<string, unknown>;

export type ProviderTarget = "openai-strict" | "anthropic" | "gemini";

export type ToolFormat = "openai" | "anthropic" | "gemini" | "mcp";

export interface SchemaFinding {
  target: ProviderTarget;
  rule: string;
  severity: "error" | "warning";
  path: string;
  message: string;
  fix: string;
}

export interface CheckReport {
  target: ProviderTarget | "all";
  valid: boolean;
  errorCount: number;
  warningCount: number;
  propertyCount: number;
  maxDepth: number;
  findings: SchemaFinding[];
}

export interface FixOptions {
  preserveHints?: boolean;
  inlineRefs?: boolean;
}

export interface FixResult {
  target: ProviderTarget;
  schema: JsonObject;
  changes: string[];
  preservedHints: number;
}

export interface CanonicalTool {
  name: string;
  description: string;
  parameters: JsonObject;
}
