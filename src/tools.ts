import type Anthropic from "@anthropic-ai/sdk";

/**
 * Level 3: Defining Tools (Capabilities)
 *
 * Tools tell Claude WHAT actions exist and WHAT JSON arguments they expect.
 * Notice there is no execution logic here yet — Claude only decides *when*
 * to call a tool and emits a structured `tool_use` request.
 * (Actual tool execution happens in Level 4: Tool Use.)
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
