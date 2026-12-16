import type { FixOptions, FixResult, JsonObject, ProviderTarget } from "./types.js";
import { GEMINI_UNSUPPORTED_KEYWORDS, OPENAI_UNSUPPORTED_KEYWORDS } from "./validator.js";

function isObj(v: unknown): v is JsonObject {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function deepClone<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T;
}

const HINT_WORTHY_KEYS = new Set([
  "format",
  "pattern",
  "minLength",
  "maxLength",
  "minimum",
  "maximum",
  "exclusiveMinimum",
  "exclusiveMaximum",
  "minItems",
  "maxItems",
  "uniqueItems",
  "default",
]);

function resolveLocalRef(root: JsonObject, ref: string): JsonObject | undefined {
  if (!ref.startsWith("#/")) return undefined;
  const parts = ref.slice(2).split("/").map((p) => p.replace(/~1/g, "/").replace(/~0/g, "~"));
  let cur: unknown = root;
  for (const part of parts) {
    if (!isObj(cur) || !(part in cur)) return undefined;
    cur = cur[part];
  }
  return isObj(cur) ? cur : undefined;
}

function inlineLocalRefs(node: JsonObject, root: JsonObject, seenRefs: Set<string>, changes: string[], ptr: string): JsonObject {
  if (typeof node.$ref === "string" && node.$ref.startsWith("#/")) {
    const refStr = node.$ref;
    if (!seenRefs.has(refStr)) {
      const target = resolveLocalRef(root, refStr);
      if (target) {
        const nextSeen = new Set(seenRefs);
        nextSeen.add(refStr);
        const merged: JsonObject = { ...deepClone(target) };
        for (const [k, v] of Object.entries(node)) {
          if (k !== "$ref") merged[k] = deepClone(v);
        }
        changes.push(`Inlined local $ref "${refStr}" at ${ptr}`);
        return inlineLocalRefs(merged, root, nextSeen, changes, ptr);
      }
    }
  }

  const out: JsonObject = { ...node };
  if (isObj(out.properties)) {
    const nextProps: JsonObject = {};
    for (const [k, v] of Object.entries(out.properties)) {
      nextProps[k] = isObj(v) ? inlineLocalRefs(v, root, seenRefs, changes, `${ptr}/properties/${k}`) : v;
    }
    out.properties = nextProps;
  }
  if (isObj(out.items)) {
    out.items = inlineLocalRefs(out.items, root, seenRefs, changes, `${ptr}/items`);
  }
  for (const bKey of ["anyOf", "oneOf", "allOf"] as const) {
    if (Array.isArray(out[bKey])) {
      out[bKey] = (out[bKey] as unknown[]).map((b, i) =>
        isObj(b) ? inlineLocalRefs(b, root, seenRefs, changes, `${ptr}/${bKey}/${i}`) : b
      );
    }
  }
  return out;
}

function makeNullableOpenAI(propSchema: JsonObject): JsonObject {
  const out = { ...propSchema };
  if (typeof out.type === "string") {
    if (out.type !== "null") {
      out.type = [out.type, "null"];
    }
    return out;
  }
  if (Array.isArray(out.type)) {
    if (!out.type.includes("null")) {
      out.type = [...out.type, "null"];
    }
    return out;
  }
  if (Array.isArray(out.anyOf)) {
    const hasNull = (out.anyOf as unknown[]).some((b) => isObj(b) && b.type === "null");
    if (!hasNull) {
      out.anyOf = [...(out.anyOf as unknown[]), { type: "null" }];
    }
    return out;
  }
  return { anyOf: [out, { type: "null" }] };
}

export function fixSchema(schema: JsonObject, target: ProviderTarget, options: FixOptions = {}): FixResult {
  const preserveHints = options.preserveHints ?? true;
  const inlineRefs = options.inlineRefs ?? (target === "gemini" || target === "openai-strict");
  const changes: string[] = [];
  let preservedHints = 0;

  let working = deepClone(schema);

  if (inlineRefs) {
    working = inlineLocalRefs(working, working, new Set(), changes, "#");
    if ("$defs" in working) {
      delete working.$defs;
      changes.push("Removed inlined $defs at #");
    }
    if ("definitions" in working) {
      delete working.definitions;
      changes.push("Removed inlined definitions at #");
    }
  }

  function transformNode(node: JsonObject, ptr: string): JsonObject {
    const out: JsonObject = { ...node };

    if (target === "openai-strict") {
      // Convert oneOf -> anyOf before stripping unsupported keywords
      if (Array.isArray(out.oneOf)) {
        out.anyOf = out.oneOf;
        delete out.oneOf;
        changes.push(`Converted oneOf -> anyOf at ${ptr}`);
      }

      // Strip unsupported keywords and optionally preserve hints in description
      const hints: string[] = [];
      for (const key of Object.keys(out)) {
        if (OPENAI_UNSUPPORTED_KEYWORDS.has(key)) {
          if (preserveHints && HINT_WORTHY_KEYS.has(key)) {
            hints.push(`${key}=${JSON.stringify(out[key])}`);
          }
          delete out[key];
          changes.push(`Removed unsupported OpenAI strict keyword "${key}" at ${ptr}`);
        }
      }
      if (hints.length > 0) {
        preservedHints += hints.length;
        const baseDesc = typeof out.description === "string" ? out.description.trim() : "";
        const suffix = `[Constraints: ${hints.join(", ")}]`;
        out.description = baseDesc ? `${baseDesc} ${suffix}` : suffix;
      }

      // Enforce additionalProperties: false and full required array on objects
      const isObjType = out.type === "object" || (Array.isArray(out.type) && out.type.includes("object")) || isObj(out.properties);
      if (isObjType) {
        if (!out.type) out.type = "object";
        if (out.additionalProperties !== false) {
          out.additionalProperties = false;
          changes.push(`Set additionalProperties: false at ${ptr}`);
        }
        if (isObj(out.properties)) {
          const propKeys = Object.keys(out.properties);
          const existingReq = new Set(Array.isArray(out.required) ? out.required.map(String) : []);
          const nextProps: JsonObject = {};
          for (const k of propKeys) {
            const child = out.properties[k];
            let fixedChild = isObj(child) ? transformNode(child, `${ptr}/properties/${k}`) : child;
            if (!existingReq.has(k) && isObj(fixedChild)) {
              fixedChild = makeNullableOpenAI(fixedChild);
              changes.push(`Promoted optional property "${k}" to required+nullable at ${ptr}`);
            }
            nextProps[k] = fixedChild;
          }
          out.properties = nextProps;
          out.required = propKeys;
        }
      }
    } else if (target === "gemini") {
      // Convert const -> enum
      if ("const" in out) {
        out.enum = [out.const];
        delete out.const;
        changes.push(`Converted const -> enum at ${ptr}`);
      }
      // Convert type array ["string", "null"] -> type: "string", nullable: true
      if (Array.isArray(out.type)) {
        const nonNull = out.type.filter((t) => t !== "null");
        const isNull = out.type.includes("null");
        out.type = nonNull[0] ?? "string";
        if (isNull) out.nullable = true;
        changes.push(`Converted type array to scalar type="${String(out.type)}"${isNull ? " + nullable:true" : ""} at ${ptr}`);
      }
      // Strip Gemini-unsupported keywords
      const hints: string[] = [];
      for (const key of Object.keys(out)) {
        if (GEMINI_UNSUPPORTED_KEYWORDS.has(key)) {
          if (preserveHints && HINT_WORTHY_KEYS.has(key)) {
            hints.push(`${key}=${JSON.stringify(out[key])}`);
          }
          delete out[key];
          changes.push(`Removed unsupported Gemini keyword "${key}" at ${ptr}`);
        }
      }
      if (hints.length > 0) {
        preservedHints += hints.length;
        const baseDesc = typeof out.description === "string" ? out.description.trim() : "";
        const suffix = `[Constraints: ${hints.join(", ")}]`;
        out.description = baseDesc ? `${baseDesc} ${suffix}` : suffix;
      }
      if (isObj(out.properties)) {
        const nextProps: JsonObject = {};
        for (const [k, v] of Object.entries(out.properties)) {
          nextProps[k] = isObj(v) ? transformNode(v, `${ptr}/properties/${k}`) : v;
        }
        out.properties = nextProps;
      }
    } else if (target === "anthropic") {
      if (ptr === "#") {
        if ("$schema" in out) {
          delete out.$schema;
          changes.push("Removed redundant $schema at #");
        }
        if (out.type !== "object") {
          out.type = "object";
          changes.push('Set root type: "object" for Anthropic input_schema');
        }
      }
      if (isObj(out.properties)) {
        const nextProps: JsonObject = {};
        for (const [k, v] of Object.entries(out.properties)) {
          nextProps[k] = isObj(v) ? transformNode(v, `${ptr}/properties/${k}`) : v;
        }
        out.properties = nextProps;
      }
    }

    if (isObj(out.items)) {
      out.items = transformNode(out.items, `${ptr}/items`);
    }
    if (Array.isArray(out.anyOf)) {
      out.anyOf = (out.anyOf as unknown[]).map((b, i) =>
        isObj(b) ? transformNode(b, `${ptr}/anyOf/${i}`) : b
      );
    }

    return out;
  }

  const fixed = transformNode(working, "#");
  return { target, schema: fixed, changes, preservedHints };
}
