import type Anthropic from "@anthropic-ai/sdk";
import fs from "node:fs/promises";
import path from "node:path";

/**
 * Level 4: Tool Use (Definitions + Execution)
 *
 * We keep the tool schemas from Level 3 and now implement `executeTool`
 * so our application actually runs the requested capability and returns
 * a structured result back to Claude.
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
  }
];

export interface ToolExecutionResult {
  content: string;
  is_error?: boolean;
}

export async function executeTool(
  name: string,
  rawInput: unknown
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
        const targetDir = path.resolve(process.cwd(), dir);
        const entries = await fs.readdir(targetDir, { withFileTypes: true });
        const formatted = entries
          .map(entry => `${entry.isDirectory() ? "[dir]" : "[file]"} ${entry.name}`)
          .join("\n");

        return {
          content: formatted || "(directory is empty)"
        };
      }

      case "read_file": {
        if (typeof input.path !== "string" || input.path.trim() === "") {
          return {
            content: 'Missing required string argument "path".',
            is_error: true
          };
        }

        const targetFile = path.resolve(process.cwd(), input.path);
        const fileContent = await fs.readFile(targetFile, "utf-8");
        return { content: fileContent };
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
      content: `Tool execution failed: ${message}`,
      is_error: true
    };
  }
}
