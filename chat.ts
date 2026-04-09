import fs from 'fs';
import readline from 'readline';
import { createRequire } from 'module';
import 'dotenv/config';
import { GoogleGenAI } from '@google/genai';
import { Ollama } from 'ollama';
import chalk from 'chalk';
import ora from 'ora';

// faiss-node is a CommonJS module — must be loaded via createRequire in ESM
const require = createRequire(import.meta.url);
const { IndexFlatL2 } = require('faiss-node');

const INDEX_PATH = './index/faiss.index';
const METADATA_PATH = './index/metadata.json';

const USE_OLLAMA = process.env.USE_OLLAMA === 'true';
const CHAT_MODEL = USE_OLLAMA
  ? process.env.OLLAMA_CHAT_MODEL || 'llama3.1'
  : process.env.GOOGLE_CHAT_MODEL || 'gemini-2.0-flash';
const EMBEDDING_MODEL = USE_OLLAMA
  ? process.env.OLLAMA_EMBEDDING_MODEL || 'nomic-embed-text'
  : process.env.GOOGLE_EMBEDDING_MODEL || 'text-embedding-004';

// Initialize Clients
const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
});

const ollama = new Ollama({ host: process.env.OLLAMA_BASE_URL || 'http://localhost:11434' });

const rl = readline.createInterface({
  input: process.stdin,
  output: process.stdout,
});

const funnyLoaders = [
  "Reticulating splines...",
  "Querying the digital void...",
  "Consulting the magic 8-ball...",
  "Spinning the hamster wheels...",
  "Doing advanced math on my fingers...",
  "Asking the Oracle of Delphi...",
  "Translating binary to English..."
];

async function main() {
  if (!fs.existsSync(INDEX_PATH)) {
    console.log(chalk.red.bold('\n🚨 WHOA THERE! No index found.'));
    console.log(chalk.yellow('Please run "npm run ingest" first so I can go to school and learn. 📚\n'));
    rl.close();
    return;
  }

  const spinner = ora('Waking up the AI...').start();
  const index = IndexFlatL2.read(INDEX_PATH);
  const metadata = JSON.parse(fs.readFileSync(METADATA_PATH, 'utf-8'));

  spinner.succeed(chalk.green('I know Kung Fu... and your data! 🥋\n'));

  console.log(chalk.cyan.bold(`✨ NexusGate RAG AI Online ✨`));
  console.log(chalk.gray(`Powered by ${chalk.magenta(CHAT_MODEL)}\n`));
  console.log(chalk.dim('Type ') + chalk.red.bold('"exit"') + chalk.dim(' to pull the plug.\n'));

  const ask = async () => {
    rl.question(chalk.yellow.bold('You 🤓 >> '), async (query) => {
      if (query.toLowerCase() === 'exit' || query.toLowerCase() === 'quit') {
        console.log(chalk.cyan('\n👋 Catch you on the flip side! Shutting down...\n'));
        rl.close();
        return;
      }

      if (!query.trim()) {
        ask();
        return;
      }

      console.log(''); // Blank line spacing
      const randomJoke = funnyLoaders[Math.floor(Math.random() * funnyLoaders.length)];
      const searchSpinner = ora(chalk.blue(randomJoke)).start();

      try {
        // 1. Embed query
        let queryVector: number[];
        if (USE_OLLAMA) {
          const response = await ollama.embeddings({
            model: EMBEDDING_MODEL,
            prompt: query,
          });
          queryVector = response.embedding;
        } else {
          const embedResponse = await ai.models.embedContent({
            model: EMBEDDING_MODEL,
            contents: [{ text: query }],
          });
          queryVector = embedResponse.embeddings?.[0]?.values || [];
        }

        // 2. Search FAISS
        const k = Math.min(7, metadata.length);

        // Ensure dimensionality matches the index
        if (queryVector.length !== index.getDimension()) {
          throw new Error(`Dimensionality mismatch! Your current embedding model produces vectors of size ${queryVector.length}, but your FAISS index expects size ${index.getDimension()}. You need to re-run "npm run ingest" when switching models!`);
        }

        const results = index.search(queryVector, k);
        const topIndices = results.labels;

        // 3. Prepare Context
        const textParts = topIndices
          .map((idx: number) => (idx !== -1 ? metadata[idx].text : ''))
          .filter(Boolean)
          .join('\n---\n');

        const inlineDataParts = topIndices
          .map((idx: number) => (idx !== -1 ? metadata[idx].inlineData : null))
          .filter(Boolean);

        const sources = Array.from(new Set(topIndices
          .map((idx: number) => (idx !== -1 ? metadata[idx].source : ''))
          .filter(Boolean)));

        // 4. Generate Response
        const now = new Date();
        const currentTimeString = now.toLocaleString('en-US', {
          weekday: 'long', year: 'numeric', month: 'long',
          day: 'numeric', hour: '2-digit', minute: '2-digit', timeZoneName: 'short'
        });

        const prompt = `
          Answer the question based ONLY on the provided context (which may include text, images, audio, or PDFs).
          If the context doesn't contain the answer, say "I don't have enough information."
          
          [SYSTEM INFO: The current date and time is ${currentTimeString}]
          
          Context Text:
          ${textParts}
          
          Question:
          ${query}
          
          Answer:
        `;
        console.log(prompt)
        let answerText = '';
        if (USE_OLLAMA) {
          const response = await ollama.chat({
            model: CHAT_MODEL,
            messages: [{ role: 'user', content: prompt }],
            options: {
              temperature: 0.3, // Lower temp for more factual RAG responses
              // top_p: 0.9,
              // top_k: 40
            }
          });
          answerText = response.message.content;
        } else {
          // Send Text + any retrieved Inline Data (Images, Audio, PDF)
          const contents: any[] = [{ text: prompt }];
          if (inlineDataParts.length > 0) {
            inlineDataParts.forEach((data: any) => contents.push({ inlineData: data }));
          }

          const response = await ai.models.generateContent({
            model: CHAT_MODEL,
            contents: contents as any,
            // config: {
            //   temperature: 0.3, // Lower temp for more factual RAG responses
            //   topP: 0.9,
            //   topK: 40
            // }
          });
          answerText = response.text || '';
        }

        searchSpinner.stop();

        console.log(`${chalk.green.bold('🤖 AI Overlord <<')} ${chalk.whiteBright(answerText)}`);

        if (sources.length > 0) {
          console.log(`\n${chalk.dim('📚 Sauce:')} ${chalk.cyan(sources.join(', '))}`);
        } else {
          console.log(`\n${chalk.dim('📚 Sauce:')} ${chalk.cyan('Thin air')}`);
        }

        console.log(chalk.gray('-'.repeat(50)) + '\n');

      } catch (error) {
        searchSpinner.stop();
        console.error(chalk.red('\n🔥 Oops, my brain melted:'), error);
      }

      ask();
    });
  };

  ask();
}

main().catch((err) => {
  console.error(chalk.red.bold('🔥 Fatal Error:'), err);
});
