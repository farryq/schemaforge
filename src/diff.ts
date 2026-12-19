import type { JsonObject } from "./types.js";

export interface SchemaDiffChange {
  severity: "breaking" | "non-breaking";
  kind:
    | "property-removed"
    | "property-added"
    | "required-added"
    | "required-removed"
    | "type-changed"
    | "enum-value-removed"
    | "enum-value-added"
    | "additional-properties-tightened";
  path: string;
  message: string;
}

export interface SchemaDiffReport {
  breakingCount: number;
  nonBreakingCount: number;
  compatible: boolean;
  changes: SchemaDiffChange[];
}

function isObj(v: unknown): v is JsonObject {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function normalizeTypes(t: unknown): string[] {
  if (typeof t === "string") return [t];
  if (Array.isArray(t)) return t.map(String).sort();
  return [];
}

export function diffSchemas(before: JsonObject, after: JsonObject): SchemaDiffReport {
  const changes: SchemaDiffChange[] = [];

  function walk(a: JsonObject, b: JsonObject, ptr: string): void {
    // 1. Type compatibility check
    const aTypes = normalizeTypes(a.type);
    const bTypes = normalizeTypes(b.type);
    if (aTypes.length > 0 && bTypes.length > 0) {
      const removedTypes = aTypes.filter((t) => !bTypes.includes(t));
      const addedTypes = bTypes.filter((t) => !aTypes.includes(t));
      if (removedTypes.length > 0) {
        changes.push({
          severity: "breaking",
          kind: "type-changed",
          path: ptr,
          message: `Type narrowed at ${ptr}: removed ${removedTypes.join(", ")} (was [${aTypes.join(", ")}], now [${bTypes.join(", ")}]).`,
        });
      } else if (addedTypes.length > 0) {
        changes.push({
          severity: "non-breaking",
          kind: "type-changed",
          path: ptr,
          message: `Type widened at ${ptr}: added ${addedTypes.join(", ")}.`,
        });
      }
    }

    // 2. Enum compatibility check
    if (Array.isArray(a.enum) && Array.isArray(b.enum)) {
      const aSet = new Set(a.enum.map((v) => JSON.stringify(v)));
      const bSet = new Set(b.enum.map((v) => JSON.stringify(v)));
      for (const v of aSet) {
        if (!bSet.has(v)) {
          changes.push({
            severity: "breaking",
            kind: "enum-value-removed",
            path: ptr,
            message: `Enum value ${v} removed at ${ptr}.`,
          });
        }
      }
      for (const v of bSet) {
        if (!aSet.has(v)) {
          changes.push({
            severity: "non-breaking",
            kind: "enum-value-added",
            path: ptr,
            message: `Enum value ${v} added at ${ptr}.`,
          });
        }
      }
    }

    // 3. additionalProperties tightened
    if (a.additionalProperties !== false && b.additionalProperties === false) {
      changes.push({
        severity: "breaking",
        kind: "additional-properties-tightened",
        path: ptr,
        message: `additionalProperties tightened to false at ${ptr}.`,
      });
    }

    // 4. Required fields
    const aReq = new Set(Array.isArray(a.required) ? a.required.map(String) : []);
    const bReq = new Set(Array.isArray(b.required) ? b.required.map(String) : []);
    for (const r of bReq) {
      if (!aReq.has(r)) {
        changes.push({
          severity: "breaking",
          kind: "required-added",
          path: `${ptr}/properties/${r}`,
          message: `Property "${r}" became required at ${ptr}.`,
        });
      }
    }
    for (const r of aReq) {
      if (!bReq.has(r)) {
        changes.push({
          severity: "non-breaking",
          kind: "required-removed",
          path: `${ptr}/properties/${r}`,
          message: `Property "${r}" is no longer required at ${ptr}.`,
        });
      }
    }

    // 5. Properties diff
    const aProps = isObj(a.properties) ? a.properties : {};
    const bProps = isObj(b.properties) ? b.properties : {};
    for (const k of Object.keys(aProps)) {
      if (!(k in bProps)) {
        changes.push({
          severity: "breaking",
          kind: "property-removed",
          path: `${ptr}/properties/${k}`,
          message: `Property "${k}" was removed at ${ptr}.`,
        });
      } else if (isObj(aProps[k]) && isObj(bProps[k])) {
        walk(aProps[k] as JsonObject, bProps[k] as JsonObject, `${ptr}/properties/${k}`);
      }
    }
    for (const k of Object.keys(bProps)) {
      if (!(k in aProps)) {
        changes.push({
          severity: "non-breaking",
          kind: "property-added",
          path: `${ptr}/properties/${k}`,
          message: `Property "${k}" was added at ${ptr}.`,
        });
      }
    }

    // 6. Array items
    if (isObj(a.items) && isObj(b.items)) {
      walk(a.items, b.items, `${ptr}/items`);
    }
  }

  walk(before, after, "#");

  const breakingCount = changes.filter((c) => c.severity === "breaking").length;
  const nonBreakingCount = changes.filter((c) => c.severity === "non-breaking").length;

  return {
    breakingCount,
    nonBreakingCount,
    compatible: breakingCount === 0,
    changes,
  };
}
