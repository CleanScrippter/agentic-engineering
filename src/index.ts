
import Anthropic from "@anthropic-ai/sdk";
import dotenv from "dotenv";
import readline from "node:readline/promises";
import { stdin, stdout } from "node:process";
import { tools } from "./tools.js";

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

  // 3. Inspect why Claude stopped ("end_turn" vs "tool_use")
  console.log(`\n[stop_reason: ${response.stop_reason}]`);

  if (response.stop_reason === "tool_use") {
    const toolUseBlocks = response.content.filter(
      (block): block is Anthropic.ToolUseBlock => block.type === "tool_use"
    );

    for (const toolCall of toolUseBlocks) {
      console.log("[Tool Requested by Claude]");
      console.log(`  id:    ${toolCall.id}`);
      console.log(`  name:  ${toolCall.name}`);
      console.log(`  input: ${JSON.stringify(toolCall.input)}`);
    }

    // Level 3 stops at tool selection so learners see the model only *requests* a tool.
    // Pop this user turn so conversationHistory stays valid without an orphaned tool_use block
    // (Anthropic requires a matching tool_result after every tool_use — we add that in Level 4).
    conversationHistory.pop();

    const textBlock = response.content.find(
      (block): block is Anthropic.TextBlock => block.type === "text"
    );

    const requestedNames = toolUseBlocks.map(t => t.name).join(", ");
    return (
      (textBlock ? `${textBlock.text}\n\n` : "") +
      `[Level 3 Demo] Claude decided to use tool(s): ${requestedNames}. Execution is added in Level 4.`
    );
  }

  // 4. Extract Claude's normal text response when no tool was needed
  const textBlock = response.content.find(
    (block): block is Anthropic.TextBlock => block.type === "text"
  );

  const assistantResponse =
    textBlock?.text ?? "No text response received.";

  // 5. Add assistant response to history
  conversationHistory.push({
    role: "assistant",
    content: response.content
  });

  return assistantResponse;
}

async function main() {

  const rl = readline.createInterface({
    input: stdin,
    output: stdout
  });

  console.log("\n=== Conversational AI Agent (Level 3: Tools) ===");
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
