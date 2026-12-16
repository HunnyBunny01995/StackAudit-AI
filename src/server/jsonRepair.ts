/**
 * Tolerant parsing for model-returned JSON.
 *
 * Free models (OpenRouter rotating roster especially) routinely return
 * JSON wrapped in code fences or prose, with trailing commas, raw
 * newlines inside strings, or truncated mid-object when output runs
 * long. Strict JSON.parse turned each of those into a dead audit
 * ("invalid JSON for engineering panel", 2026-12-15). This module
 * extracts and repairs what it safely can; callers retry the model
 * once when even repair fails.
 */

function tryParse(text: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(text);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Scan JSON-ish text once, producing a repaired version:
 * - raw control characters inside strings are escaped
 * - trailing commas before ] or } are dropped
 * - an unterminated string / unclosed brackets (truncated output)
 *   are closed in stack order
 */
export function repairJsonText(input: string): string {
  let out = '';
  const stack: string[] = [];
  let inString = false;
  let escaped = false;

  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];

    if (inString) {
      if (escaped) {
        out += ch;
        escaped = false;
        continue;
      }
      if (ch === '\\') {
        out += ch;
        escaped = true;
        continue;
      }
      if (ch === '"') {
        out += ch;
        inString = false;
        continue;
      }
      if (ch === '\n') { out += '\\n'; continue; }
      if (ch === '\r') { out += '\\r'; continue; }
      if (ch === '\t') { out += '\\t'; continue; }
      if (ch < ' ') {
        out += `\\u${ch.charCodeAt(0).toString(16).padStart(4, '0')}`;
        continue;
      }
      out += ch;
      continue;
    }

    if (ch === '"') {
      inString = true;
      out += ch;
      continue;
    }
    if (ch === '{' || ch === '[') {
      stack.push(ch);
      out += ch;
      continue;
    }
    if (ch === '}' || ch === ']') {
      // Drop a trailing comma directly before the closer.
      out = out.replace(/,\s*$/, '');
      const open = ch === '}' ? '{' : '[';
      if (stack[stack.length - 1] === open) stack.pop();
      out += ch;
      continue;
    }
    out += ch;
  }

  if (inString) {
    // Truncated mid-string: drop a dangling escape, close the string.
    if (escaped) out = out.slice(0, -1);
    out += '"';
  }
  // Truncated after a comma or colon: make the tail parseable.
  out = out.replace(/,\s*$/, '');
  if (/:\s*$/.test(out)) out += 'null';
  while (stack.length > 0) {
    out += stack.pop() === '{' ? '}' : ']';
  }
  return out;
}

/**
 * Parse model output into an object, tolerating fences, surrounding
 * prose, and the common breakages above. Returns null when nothing
 * usable can be recovered.
 */
export function parseModelJson(text: string): Record<string, unknown> | null {
  const raw = (text ?? '').trim();
  if (!raw) return null;

  const direct = tryParse(raw);
  if (direct) return direct;

  // Strip a markdown code fence if present.
  const unfenced = raw
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```\s*$/, '')
    .trim();
  const fromFence = tryParse(unfenced);
  if (fromFence) return fromFence;

  // Extract the outermost object span (prose before/after the JSON).
  const start = unfenced.indexOf('{');
  if (start === -1) return null;
  const end = unfenced.lastIndexOf('}');
  const span = end > start ? unfenced.slice(start, end + 1) : unfenced.slice(start);
  const fromSpan = tryParse(span);
  if (fromSpan) return fromSpan;

  // Repair pass on the span (also handles truncation with no closing }).
  return tryParse(repairJsonText(span));
}
