import type Anthropic from "@anthropic-ai/sdk";
import fs from "node:fs/promises";
import path from "node:path";
import {
  redactSecrets,
  truncateToolOutput,
  validateWorkspacePath
} from "./guardrails.js";

/**
 * Level 7: Guardrails on Tool Execution
 *
 * Adds `write_file` (a mutating action) alongside `list_files` and `read_file`,
 * and enforces deterministic guardrails inside `executeTool`:
 *   - Path sandboxing & `.env` protection
 *   - Human-in-the-loop (HITL) approval before writing files
 *   - Output truncation and secret redaction
 */
export const tools: Anthropic.Tool[] = [
  {
    name: "list_files",
    description:
      "List files and folders inside a directory of the local project. Use this to discover project structure or find filenames before reading them.",
    input_schema: {
      type: "object",
      properties: {
        directory: {
          type: "string",
          description:
            'Relative path to the directory to inspect, e.g. "." for project root or "src".'
        }
      },
      required: []
    }
  },
  {
    name: "read_file",
    description:
      "Read the text contents of a file in the local project. Use this when the user asks about a specific file, configuration, or source code.",
    input_schema: {
      type: "object",
      properties: {
        path: {
          type: "string",
          description:
            'Relative path to the file, e.g. "package.json" or "src/index.ts".'
        }
      },
      required: ["path"]
    }
  },
  {
    name: "write_file",
    description:
      "Create or overwrite a text file inside the local project. Requires user confirmation before writing.",
    input_schema: {
      type: "object",
      properties: {
        path: {
          type: "string",
          description: 'Relative path of the file to write, e.g. "PROJECT_SUMMARY.md".'
        },
        content: {
          type: "string",
          description: "The full UTF-8 text content to write into the file."
        }
      },
      required: ["path", "content"]
    }
  }
];

export interface ToolExecutionResult {
  content: string;
  is_error?: boolean;
}

export type ConfirmActionFn = (description: string) => Promise<boolean>;

export async function executeTool(
  name: string,
  rawInput: unknown,
  confirmAction?: ConfirmActionFn
): Promise<ToolExecutionResult> {
  const input =
    typeof rawInput === "object" && rawInput !== null
      ? (rawInput as Record<string, unknown>)
      : {};

  try {
    switch (name) {
      case "list_files": {
        const dir =
          typeof input.directory === "string" && input.directory.trim() !== ""
            ? input.directory
            : ".";

        const check = validateWorkspacePath(dir);
        if (!check.allowed) {
          console.log(`  [Guardrail Blocked] ${check.reason}`);
          return { content: check.reason, is_error: true };
        }

        const entries = await fs.readdir(check.resolvedPath, {
          withFileTypes: true
        });
        const formatted = entries
          .map(entry => `${entry.isDirectory() ? "[dir]" : "[file]"} ${entry.name}`)
          .join("\n");

        return {
          content: truncateToolOutput(formatted || "(directory is empty)")
        };
      }

      case "read_file": {
        if (typeof input.path !== "string" || input.path.trim() === "") {
          return {
            content: 'Missing required string argument "path".',
            is_error: true
          };
        }

        const check = validateWorkspacePath(input.path);
        if (!check.allowed) {
          console.log(`  [Guardrail Blocked] ${check.reason}`);
          return { content: check.reason, is_error: true };
        }

        const fileContent = await fs.readFile(check.resolvedPath, "utf-8");
        return {
          content: redactSecrets(truncateToolOutput(fileContent))
        };
      }

      case "write_file": {
        if (typeof input.path !== "string" || input.path.trim() === "") {
          return {
            content: 'Missing required string argument "path".',
            is_error: true
          };
        }

        if (typeof input.content !== "string") {
          return {
            content: 'Missing required string argument "content".',
            is_error: true
          };
        }

        const check = validateWorkspacePath(input.path);
        if (!check.allowed) {
          console.log(`  [Guardrail Blocked] ${check.reason}`);
          return { content: check.reason, is_error: true };
        }

        // Human-in-the-loop guardrail: require explicit confirmation for writes
        if (confirmAction) {
          const approved = await confirmAction(
            `write_file -> "${input.path}" (${input.content.length} chars)`
          );
          if (!approved) {
            return {
              content: `User denied permission to write "${input.path}".`,
              is_error: true
            };
          }
        }

        await fs.mkdir(path.dirname(check.resolvedPath), { recursive: true });
        await fs.writeFile(check.resolvedPath, input.content, "utf-8");
        return {
          content: `Successfully wrote ${input.content.length} characters to "${input.path}".`
        };
      }

      default:
        return {
          content: `Unknown tool: ${name}`,
          is_error: true
        };
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      content: redactSecrets(`Tool execution failed: ${message}`),
      is_error: true
    };
  }
}
