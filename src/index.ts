
import Anthropic from "@anthropic-ai/sdk";
import dotenv from "dotenv";
import readline from "node:readline/promises";
import { stdin, stdout } from "node:process";

dotenv.config();

// Initialize Anthropic client
const client = new Anthropic({
  apiKey: process.env.ANTHROPIC_API_KEY
});

const MODEL =
  process.env.ANTHROPIC_MODEL || "claude-sonnet-5";

async function askClaude(userInput: string): Promise<string> {

  const response = await client.messages.create({
    model: MODEL,
    max_tokens: 1024,
    messages: [
      {
        role: "user",
        content: userInput
      }
    ]
  });

  const textBlock = response.content.find(
    block => block.type === "text"
  );

  return textBlock?.text ?? "No text response received.";
}

async function main() {

  const rl = readline.createInterface({
    input: stdin,
    output: stdout
  });

  console.log("\n=== My First AI Agent ===");
  console.log("Type 'exit' to quit.\n");

  while (true) {

    const input = await rl.question("You: ");

    if (input.toLowerCase() === "exit") {
      break;
    }

    try {
      const answer = await askClaude(input);
      console.log("\nClaude:", answer, "\n");
    } catch (error) {
      console.error("Error:", error);
    }
  }

  rl.close();
}

main();