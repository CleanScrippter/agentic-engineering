
import Anthropic from "@anthropic-ai/sdk";
import dotenv from "dotenv";
import readline from "node:readline/promises";
import { stdin, stdout } from "node:process";
import { tools, executeTool, type ConfirmActionFn } from "./tools.js";
import { SYSTEM_PROMPT, cachedSystemPrompt } from "./prompt.js";
import {
  MAX_AGENT_STEPS,
  redactSecrets,
  validateUserInput
} from "./guardrails.js";

export { SYSTEM_PROMPT };

dotenv.config();

const client = new Anthropic({
  apiKey: process.env.ANTHROPIC_API_KEY
});

const MODEL =
  process.env.ANTHROPIC_MODEL || "claude-sonnet-5-5";
const MAX_TOKENS = 4096;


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
  content: Anthropic.ContentBlock[],
  confirmAction: ConfirmActionFn
): Promise<Anthropic.ToolResultBlockParam[]> {
  const toolUseBlocks = content.filter(
    (block): block is Anthropic.ToolUseBlock => block.type === "tool_use"
  );

  const toolResults: Anthropic.ToolResultBlockParam[] = [];

  for (const toolCall of toolUseBlocks) {
    console.log(`  [Executing Tool] ${toolCall.name}(${JSON.stringify(toolCall.input)})`);

    const result = await executeTool(toolCall.name, toolCall.input, confirmAction);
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

async function askClaude(
  userInput: string,
  confirmAction: ConfirmActionFn
): Promise<string> {
  const historyLengthBeforeTurn = conversationHistory.length;

  try {
    // 1. Add the user's goal/question to history
    conversationHistory.push({
      role: "user",
      content: userInput
    });

    // 2. Agent Loop with a hard MAX_AGENT_STEPS guardrail
    let step = 0;

    while (step < MAX_AGENT_STEPS) {
      step++;

      const response = await client.messages.create({
        model: MODEL,
        system: cachedSystemPrompt,
        max_tokens: MAX_TOKENS,
        tools,
        messages: buildCachedMessages(conversationHistory)
      });

      const cacheWrite = response.usage.cache_creation_input_tokens ?? 0;
      const cacheRead = response.usage.cache_read_input_tokens ?? 0;

      console.log(
        `\n[Step ${step}/${MAX_AGENT_STEPS} | stop_reason: ${response.stop_reason} | ` +
          `uncached_in=${response.usage.input_tokens}, cache_write=${cacheWrite}, cache_read=${cacheRead}, out=${response.usage.output_tokens}]`
      );

      // Exit loop when Claude is not requesting tool execution
      if (response.stop_reason !== "tool_use") {
        // Never leave an unexecuted/truncated tool_use block in history (e.g. if stop_reason === "max_tokens")
        const safeContent = response.content.filter(
          block => block.type !== "tool_use"
        );
        const finalText = extractText(safeContent);

        if (response.stop_reason === "max_tokens") {
          const truncatedNotice =
            (finalText ? `${finalText}\n\n` : "") +
            `[Guardrail] Response stopped at max_tokens (${MAX_TOKENS}) before finishing.`;
          conversationHistory.push({
            role: "assistant",
            content: truncatedNotice
          });
          return redactSecrets(truncatedNotice);
        }

        conversationHistory.push({
          role: "assistant",
          content: safeContent.length > 0 ? safeContent : "No text response received."
        });

        return redactSecrets(finalText || "No text response received.");
      }

      // If we hit the step budget and Claude still wants more tools, stop safely
      // without leaving an orphaned tool_use block in conversationHistory.
      if (step >= MAX_AGENT_STEPS) {
        const limitMessage = `[Guardrail] Stopped after reaching max agent steps (${MAX_AGENT_STEPS}).`;
        conversationHistory.push({
          role: "assistant",
          content: limitMessage
        });
        return limitMessage;
      }

      // Record Claude's tool_use turn and execute every requested tool
      conversationHistory.push({
        role: "assistant",
        content: response.content
      });

      const toolResults = await runToolCalls(response.content, confirmAction);

      conversationHistory.push({
        role: "user",
        content: toolResults
      });
    }

    return `[Guardrail] Stopped after reaching max agent steps (${MAX_AGENT_STEPS}).`;
  } catch (error) {
    // Roll back this turn so a transient/400 API error doesn't poison future turns
    conversationHistory.length = historyLengthBeforeTurn;
    throw error;
  }
}

async function main() {

  const rl = readline.createInterface({
    input: stdin,
    output: stdout
  });

  const confirmAction: ConfirmActionFn = async (description: string) => {
    const answer = await rl.question(
      `\n[Guardrail: Approval Required] Allow ${description}? (y/n): `
    );
    return ["y", "yes"].includes(answer.trim().toLowerCase());
  };

  console.log("\n=== Conversational AI Agent (Level 7: Guardrails) ===");
  console.log(`Loaded ${tools.length} tool(s): ${tools.map(t => t.name).join(", ")}`);
  console.log(
    `Guardrails active: max_steps=${MAX_AGENT_STEPS}, workspace sandbox, .env protection, HITL write approval.`
  );
  console.log("Type 'exit' to quit.\n");

  while (true) {

    const input = await rl.question("You: ");

    if (input.toLowerCase() === "exit") {
      break;
    }

    // Input guardrail runs before hitting the LLM API
    const inputCheck = validateUserInput(input);
    if (!inputCheck.allowed) {
      console.log(`\n[Guardrail Blocked Input] ${inputCheck.reason}\n`);
      continue;
    }

    try {
      const answer = await askClaude(input, confirmAction);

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
