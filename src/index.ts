
import Anthropic from "@anthropic-ai/sdk";
import dotenv from "dotenv";
import readline from "node:readline/promises";
import { stdin, stdout } from "node:process";
import { tools, executeTool } from "./tools.js";

dotenv.config();

const client = new Anthropic({
  apiKey: process.env.ANTHROPIC_API_KEY
});

const MODEL =
  process.env.ANTHROPIC_MODEL || "claude-sonnet-5-5";


export const SYSTEM_PROMPT = `You are a helpful personal AI assistant. Your name is Bob and you are a support agent. You will answer questions, provide information,
and assist with tasks to the best of your ability. Please be concise and clear in your responses.
When asked about files, folders, or code in the local project, use the provided tools instead of guessing.`;

// Our session-level conversation state
const conversationHistory: Anthropic.MessageParam[] = [];

function extractText(content: Anthropic.ContentBlock[]): string {
  return content
    .filter((block): block is Anthropic.TextBlock => block.type === "text")
    .map(block => block.text)
    .join("\n");
}

async function askClaude(userInput: string): Promise<string> {

  // 1. Add new user message to history
  conversationHistory.push({
    role: "user",
    content: userInput
  });

  // 2. Send conversation history + declared tool capabilities
  const response = await client.messages.create({
    model: MODEL,
    system: SYSTEM_PROMPT,
    max_tokens: 1024,
    tools,
    messages: conversationHistory
  });

  console.log(`\n[stop_reason: ${response.stop_reason}]`);

  // 3. If Claude requested tools, execute them and send tool_result back (single round)
  if (response.stop_reason === "tool_use") {
    // Save Claude's assistant turn (including its tool_use blocks) to history
    conversationHistory.push({
      role: "assistant",
      content: response.content
    });

    const toolUseBlocks = response.content.filter(
      (block): block is Anthropic.ToolUseBlock => block.type === "tool_use"
    );

    const toolResults: Anthropic.ToolResultBlockParam[] = [];

    for (const toolCall of toolUseBlocks) {
      console.log(`[Executing Tool] ${toolCall.name}(${JSON.stringify(toolCall.input)})`);

      const result = await executeTool(toolCall.name, toolCall.input);
      const preview =
        result.content.length > 160
          ? `${result.content.slice(0, 160)}...`
          : result.content;
      console.log(`[Tool Result] is_error=${Boolean(result.is_error)} -> ${preview}`);

      toolResults.push({
        type: "tool_result",
        tool_use_id: toolCall.id,
        content: result.content,
        ...(result.is_error ? { is_error: true } : {})
      });
    }

    // Send tool results back to Claude as a user message
    conversationHistory.push({
      role: "user",
      content: toolResults
    });

    // 4. Ask Claude to produce a final answer grounded in the tool output
    const followUp = await client.messages.create({
      model: MODEL,
      system: SYSTEM_PROMPT,
      max_tokens: 1024,
      tools,
      messages: conversationHistory
    });

    console.log(`[follow-up stop_reason: ${followUp.stop_reason}]`);

    // If Claude wants to chain *another* tool call, we hit Level 4's single-turn boundary!
    if (followUp.stop_reason === "tool_use") {
      const nextTools = followUp.content
        .filter((b): b is Anthropic.ToolUseBlock => b.type === "tool_use")
        .map(b => b.name)
        .join(", ");

      const limitMessage =
        `[Level 4 Limit] Claude wants to call another tool (${nextTools}) based on the first result.\n` +
        `Single-turn Tool Use only handles one round — we'll solve multi-step chaining with an Agent Loop in Level 5!`;

      conversationHistory.push({
        role: "assistant",
        content: limitMessage
      });

      return limitMessage;
    }

    conversationHistory.push({
      role: "assistant",
      content: followUp.content
    });

    return extractText(followUp.content) || "No text response received.";
  }

  // 5. Normal text response when no tool was needed
  conversationHistory.push({
    role: "assistant",
    content: response.content
  });

  return extractText(response.content) || "No text response received.";
}

async function main() {

  const rl = readline.createInterface({
    input: stdin,
    output: stdout
  });

  console.log("\n=== Conversational AI Agent (Level 4: Tool Use) ===");
  console.log(`Loaded ${tools.length} tool(s): ${tools.map(t => t.name).join(", ")}`);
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
