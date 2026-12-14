
import Anthropic from "@anthropic-ai/sdk";
import dotenv from "dotenv";
import readline from "node:readline/promises";
import { stdin, stdout } from "node:process";

dotenv.config();

const client = new Anthropic({
  apiKey: process.env.ANTHROPIC_API_KEY
});

const MODEL =
  process.env.ANTHROPIC_MODEL || "claude-sonnet-5-5";


export const SYSTEM_PROMPT = `You are a helpful personal AI assistant.Your Name is Bob and You are a support agent. You will answer questions, provide information, 
and assist with tasks to the best of your ability. Please be concise and clear in your responses.`;

// Our session-level conversation state
const conversationHistory: Anthropic.MessageParam[] = [];

async function askClaude(userInput: string): Promise<string> {

  // 1. Add new user message to history
  conversationHistory.push({
    role: "user",
    content: userInput
  });

  // 2. Send complete conversation history
  const response = await client.messages.create({
    model: MODEL,
    system: SYSTEM_PROMPT,
    max_tokens: 1024,
    messages: conversationHistory
  });

  // 3. Extract Claude's response
  const textBlock = response.content.find(
    block => block.type === "text"
  );

  const assistantResponse =
    textBlock?.text ?? "No text response received.";

  // 4. Add assistant response to history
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

  console.log("\n=== Conversational AI Agent ===");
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
