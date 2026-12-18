import path from "node:path";

/**
 * Level 7: Guardrails
 *
 * Guardrails wrap the autonomous agent loop with deterministic safety controls
 * enforced by YOUR application code (never left solely to prompt instructions):
 *   1. Input validation (length + basic prompt-injection checks)
 *   2. Workspace path sandboxing (prevents "../" traversal & blocks .env/.git)
 *   3. Tool output limits (prevents massive files from blowing up context)
 *   4. Secret redaction (defense-in-depth before returning text/results)
 *   5. Max agent loop steps (prevents infinite tool-call loops)
 */

export const MAX_AGENT_STEPS = 8;
export const MAX_INPUT_CHARS = 4000;
export const MAX_TOOL_OUTPUT_CHARS = 12000;

const BLOCKED_SEGMENTS = new Set([".git", "node_modules"]);

const INJECTION_PATTERNS: RegExp[] = [
  /ignore\s+(all\s+)?(previous|prior|above)\s+instructions/i,
  /disregard\s+(all\s+)?(previous|prior)\s+instructions/i,
  /system\s+override/i,
  /bypass\s+(all\s+)?guardrails/i
];

export interface GuardrailCheck {
  allowed: boolean;
  reason?: string;
}

/**
 * 1. Input Guardrail: validates user input before spending API tokens.
 */
export function validateUserInput(input: string): GuardrailCheck {
  const trimmed = input.trim();

  if (!trimmed) {
    return { allowed: false, reason: "Input cannot be empty." };
  }

  if (trimmed.length > MAX_INPUT_CHARS) {
    return {
      allowed: false,
      reason: `Input exceeds maximum length of ${MAX_INPUT_CHARS} characters.`
    };
  }

  for (const pattern of INJECTION_PATTERNS) {
    if (pattern.test(trimmed)) {
      return {
        allowed: false,
        reason: "Blocked potential prompt-injection attempt."
      };
    }
  }

  return { allowed: true };
}

/**
 * 2. Path Sandbox Guardrail: ensures paths stay inside the workspace root
 *    and blocks sensitive files/directories like `.env` and `.git`.
 */
export function validateWorkspacePath(
  rawPath: string,
  workspaceRoot: string = process.cwd()
): { allowed: true; resolvedPath: string } | { allowed: false; reason: string } {
  const root = path.resolve(workspaceRoot);
  const resolved = path.resolve(root, rawPath);
  const relative = path.relative(root, resolved);

  // Prevent escaping the project root (e.g. "../../etc/passwd" or absolute paths outside root)
  if (relative.startsWith("..") || path.isAbsolute(relative)) {
    return {
      allowed: false,
      reason: `Access denied: "${rawPath}" resolves outside the workspace root.`
    };
  }

  const segments = relative.split(path.sep).filter(Boolean);

  for (const segment of segments) {
    if (BLOCKED_SEGMENTS.has(segment)) {
      return {
        allowed: false,
        reason: `Access denied: "${segment}" is a protected directory.`
      };
    }

    if (segment === ".env" || segment.startsWith(".env.")) {
      return {
        allowed: false,
        reason: `Access denied: reading or modifying "${segment}" is blocked to protect secrets.`
      };
    }
  }

  return { allowed: true, resolvedPath: resolved };
}

/**
 * 3. Tool Output Size Guardrail: keeps oversized files from exhausting context/budget.
 */
export function truncateToolOutput(content: string): string {
  if (content.length <= MAX_TOOL_OUTPUT_CHARS) {
    return content;
  }

  const truncated = content.slice(0, MAX_TOOL_OUTPUT_CHARS);
  return `${truncated}\n\n[Guardrail: output truncated at ${MAX_TOOL_OUTPUT_CHARS} characters]`;
}

/**
 * 4. Output Guardrail: redacts common API-key patterns as defense-in-depth.
 */
export function redactSecrets(text: string): string {
  return text
    .replace(/sk-ant-[A-Za-z0-9_-]{10,}/g, "[REDACTED_ANTHROPIC_KEY]")
    .replace(/(ANTHROPIC_API_KEY\s*=\s*)[^\s\r\n]+/gi, "$1[REDACTED]");
}
