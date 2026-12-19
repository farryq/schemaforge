import type { JsonObject } from "./types.js";

function splitTopLevel(str: string, sep: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let inQuote: string | null = null;
  let buf = "";

  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    if (inQuote) {
      buf += ch;
      if (ch === inQuote && str[i - 1] !== "\\") inQuote = null;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") {
      inQuote = ch;
      buf += ch;
      continue;
    }
    if (ch === "{" || ch === "[" || ch === "(" || ch === "<") depth++;
    else if (ch === "}" || ch === "]" || ch === ")" || ch === ">") depth--;

    if (depth === 0 && ch === sep) {
      if (buf.trim()) parts.push(buf.trim());
      buf = "";
    } else {
      buf += ch;
    }
  }
  if (buf.trim()) parts.push(buf.trim());
  return parts;
}

function parseTsTypeExpr(rawType: string): JsonObject {
  const t = rawType.trim().replace(/;$/, "").trim();

  // Union types: e.g. "low" | "high" or string | null
  const unionParts = splitTopLevel(t, "|");
  if (unionParts.length > 1) {
    const hasNull = unionParts.some((p) => p === "null" || p === "undefined");
    const nonNull = unionParts.filter((p) => p !== "null" && p !== "undefined");

    // All string literals -> enum
    const literalMatches = nonNull.map((p) => p.match(/^["'](.*)["']$/));
    if (nonNull.length > 0 && literalMatches.every(Boolean)) {
      const values = literalMatches.map((m) => m![1]);
      return {
        type: hasNull ? ["string", "null"] : "string",
        enum: hasNull ? [...values, null] : values,
      };
    }

    // Single non-null type + null -> nullable
    if (nonNull.length === 1 && hasNull) {
      const base = parseTsTypeExpr(nonNull[0]);
      if (typeof base.type === "string") {
        return { ...base, type: [base.type, "null"] };
      }
      return { anyOf: [base, { type: "null" }] };
    }

    return { anyOf: unionParts.map((p) => parseTsTypeExpr(p)) };
  }

  // Array shorthand: T[]
  if (t.endsWith("[]")) {
    return { type: "array", items: parseTsTypeExpr(t.slice(0, -2)) };
  }

  // Generic Array<T>
  const arrMatch = t.match(/^Array<(.+)>$/);
  if (arrMatch) {
    return { type: "array", items: parseTsTypeExpr(arrMatch[1]) };
  }

  // Record<string, V>
  const recMatch = t.match(/^Record<[^,]+,\s*(.+)>$/);
  if (recMatch) {
    return { type: "object", additionalProperties: parseTsTypeExpr(recMatch[1]) };
  }

  // Inline object { ... }
  if (t.startsWith("{") && t.endsWith("}")) {
    return parseObjectBody(t.slice(1, -1));
  }

  // String literal
  const strLit = t.match(/^["'](.*)["']$/);
  if (strLit) return { type: "string", const: strLit[1] };

  // Primitives
  if (t === "string") return { type: "string" };
  if (t === "number") return { type: "number" };
  if (t === "boolean") return { type: "boolean" };
  if (t === "null") return { type: "null" };

  return { type: "object", description: `TypeScript reference: ${t}` };
}

function parseObjectBody(body: string): JsonObject {
  const properties: Record<string, JsonObject> = {};
  const required: string[] = [];

  const lines = body.replace(/\r\n/g, "\n").split("\n");
  let pendingDoc: string[] = [];
  let inBlockComment = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;

    if (line.startsWith("/**")) {
      inBlockComment = !line.endsWith("*/");
      const cleaned = line.replace(/^\/\*\*\s*/, "").replace(/\*\/$/, "").trim();
      if (cleaned) pendingDoc.push(cleaned);
      continue;
    }
    if (inBlockComment) {
      if (line.endsWith("*/")) inBlockComment = false;
      const cleaned = line.replace(/^\*\s?/, "").replace(/\*\/$/, "").trim();
      if (cleaned) pendingDoc.push(cleaned);
      continue;
    }
    if (line.startsWith("//")) {
      pendingDoc.push(line.replace(/^\/\/\s?/, "").trim());
      continue;
    }

    const propMatch = line.match(/^(?:readonly\s+)?([A-Za-z_$][A-Za-z0-9_$]*)(\?)?\s*:\s*(.+?)\s*;?$/);
    if (propMatch) {
      const name = propMatch[1];
      const optional = Boolean(propMatch[2]);
      let typeExpr = propMatch[3].trim();

      // Handle multi-line inline object property
      let braceBalance = (typeExpr.match(/\{/g) ?? []).length - (typeExpr.match(/\}/g) ?? []).length;
      while (braceBalance > 0 && i + 1 < lines.length) {
        i++;
        const nextLine = lines[i].trim();
        typeExpr += "\n" + nextLine;
        braceBalance += (nextLine.match(/\{/g) ?? []).length - (nextLine.match(/\}/g) ?? []).length;
      }

      const propSchema = parseTsTypeExpr(typeExpr.replace(/;$/, ""));
      if (pendingDoc.length > 0) {
        propSchema.description = pendingDoc.join(" ");
        pendingDoc = [];
      }
      properties[name] = propSchema;
      if (!optional) required.push(name);
    }
  }

  return {
    type: "object",
    properties,
    required,
  };
}

export function extractSchemaFromTypeScript(source: string, typeName?: string): JsonObject {
  const declRe = /(?:export\s+)?(?:interface\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*\{|type\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*=\s*\{)/g;
  let match: RegExpExecArray | null;
  let chosenBody: string | null = null;
  let chosenName: string | null = null;

  while ((match = declRe.exec(source)) !== null) {
    const name = match[1] ?? match[2];
    if (typeName && name !== typeName) continue;

    // Extract balanced brace body
    const openIdx = declRe.lastIndex - 1;
    let depth = 0;
    let closeIdx = -1;
    for (let i = openIdx; i < source.length; i++) {
      if (source[i] === "{") depth++;
      else if (source[i] === "}") {
        depth--;
        if (depth === 0) {
          closeIdx = i;
          break;
        }
      }
    }
    if (closeIdx > openIdx) {
      chosenBody = source.slice(openIdx + 1, closeIdx);
      chosenName = name;
      break;
    }
  }

  if (!chosenBody || !chosenName) {
    throw new Error(
      typeName
        ? `Could not find TypeScript interface/type "${typeName}".`
        : "Could not find any TypeScript interface or object type declaration."
    );
  }

  return {
    title: chosenName,
    ...parseObjectBody(chosenBody),
  };
}
