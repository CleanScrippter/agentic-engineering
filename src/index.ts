
import Anthropic from "@anthropic-ai/sdk";
import dotenv from "dotenv";
import readline from "node:readline/promises";
import { stdin, stdout } from "node:process";
import { tools, executeTool } from "./tools.js";
import { SYSTEM_PROMPT, cachedSystemPrompt } from "./prompt.js";

export { SYSTEM_PROMPT };

dotenv.config();

const client = new Anthropic({
  apiKey: process.env.ANTHROPIC_API_KEY
});

const MODEL =
  process.env.ANTHROPIC_MODEL || "claude-sonnet-5-5";


// Our session-level conversation state
const conversationHistory: Anthropic.MessageParam[] = [];

function extractText(content: Anthropic.ContentBlock[]): string {
  return content
    .filter((block): block is Anthropic.TextBlock => block.type === "text")
    .map(block => block.text)
    .join("\n");
}

/**
 * Adds a second cache breakpoint on the latest user message in the request
 * (without mutating `conversationHistory`) so multi-step tool results and
 * prior conversation turns are also served from cache on subsequent steps.
 */
function buildCachedMessages(
  history: Anthropic.MessageParam[]
): Anthropic.MessageParam[] {
  if (history.length === 0) {
    return history;
  }

  return history.map((message, index) => {
    if (index !== history.length - 1 || message.role !== "user") {
      return message;
    }

    if (typeof message.content === "string") {
      return {
        role: "user",
        content: [
          {
            type: "text",
            text: message.content,
            cache_control: { type: "ephemeral" }
          }
        ]
      };
    }

    if (message.content.length === 0) {
      return message;
    }

    const updatedBlocks = message.content.map((block, blockIdx) =>
      blockIdx === message.content.length - 1
        ? { ...block, cache_control: { type: "ephemeral" as const } }
        : block
    );

    return {
      role: "user",
      content: updatedBlocks
    };
  });
}

async function runToolCalls(
  content: Anthropic.ContentBlock[]
): Promise<Anthropic.ToolResultBlockParam[]> {
  const toolUseBlocks = content.filter(
    (block): block is Anthropic.ToolUseBlock => block.type === "tool_use"
  );

  const toolResults: Anthropic.ToolResultBlockParam[] = [];

  for (const toolCall of toolUseBlocks) {
    console.log(`  [Executing Tool] ${toolCall.name}(${JSON.stringify(toolCall.input)})`);

    const result = await executeTool(toolCall.name, toolCall.input);
    const preview =
      result.content.length > 140
        ? `${result.content.slice(0, 140)}...`
        : result.content;
    console.log(`  [Tool Result] is_error=${Boolean(result.is_error)} -> ${preview}`);

    toolResults.push({
      type: "tool_result",
      tool_use_id: toolCall.id,
      content: result.content,
      ...(result.is_error ? { is_error: true } : {})
    });
  }

  return toolResults;
}

async function askClaude(userInput: string): Promise<string> {
  // 1. Add the user's goal/question to history
  conversationHistory.push({
    role: "user",
    content: userInput
  });

  // 2. Agent Loop: keep reasoning -> acting -> observing until Claude stops requesting tools
  let step = 0;

  while (true) {
    step++;

    const response = await client.messages.create({
      model: MODEL,
      system: cachedSystemPrompt,
      max_tokens: 1024,
      tools,
      messages: buildCachedMessages(conversationHistory)
    });

    // Record Claude's turn (text and/or tool_use blocks)
    conversationHistory.push({
      role: "assistant",
      content: response.content
    });

    const cacheWrite = response.usage.cache_creation_input_tokens ?? 0;
    const cacheRead = response.usage.cache_read_input_tokens ?? 0;

    console.log(
      `\n[Step ${step} | stop_reason: ${response.stop_reason} | ` +
        `uncached_in=${response.usage.input_tokens}, cache_write=${cacheWrite}, cache_read=${cacheRead}, out=${response.usage.output_tokens}]`
    );

    // Exit loop when Claude is done (e.g. "end_turn")
    if (response.stop_reason !== "tool_use") {
      return extractText(response.content) || "No text response received.";
    }

    // Execute every requested tool and feed results back for the next step
    const toolResults = await runToolCalls(response.content);

    conversationHistory.push({
      role: "user",
      content: toolResults
    });
  }
}

async function main() {

  const rl = readline.createInterface({
    input: stdin,
    output: stdout
  });

  console.log("\n=== Conversational AI Agent (Level 6: Prompt Caching) ===");
  console.log(`Loaded ${tools.length} tool(s): ${tools.map(t => t.name).join(", ")}`);
  console.log("Prompt caching enabled on system prompt + conversation prefix.");
  console.log("Type 'exit' to quit.\n");

  while (true) {

    const input = await rl.question("You: ");

    if (input.toLowerCase() === "exit") {
      break;
    }

    try {
      const answer = await askClaude(input);

      console.log("\nClaude:", answer, "\n");

      // Display conversation state for learning purposes
      console.log(
        "Messages in history:",
        conversationHistory.length
      );

    } catch (error) {
      console.error("Error:", error);
    }
  }

  rl.close();
}

main();
