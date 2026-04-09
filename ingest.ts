import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';
import { pathToFileURL } from 'url';
import 'dotenv/config';
import { GoogleGenAI } from '@google/genai';
import { Ollama } from 'ollama';

// CommonJS modules loaded via createRequire for ESM compatibility
const require = createRequire(import.meta.url);
const { IndexFlatL2 } = require('faiss-node');
const { PDFParse } = require('pdf-parse');
const mammoth = require('mammoth');
const fsExtra = require('fs-extra');

const DATA_DIR = './data-sources';
const INDEX_PATH = './index/faiss.index';
const METADATA_PATH = './index/metadata.json';
const USE_OLLAMA = process.env.USE_OLLAMA === 'true';
const EMBEDDING_MODEL = USE_OLLAMA
  ? process.env.OLLAMA_EMBEDDING_MODEL || 'nomic-embed-text'
  : process.env.GOOGLE_EMBEDDING_MODEL || 'text-embedding-004';

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
});

const ollama = new Ollama({ host: process.env.OLLAMA_BASE_URL || 'http://localhost:11434' });

function getMimeType(ext: string): string | null {
  switch (ext) {
    case '.pdf': return 'application/pdf';
    case '.png': return 'image/png';
    case '.jpg': case '.jpeg': return 'image/jpeg';
    case '.mp3': return 'audio/mp3';
    case '.wav': return 'audio/wav';
    case '.mpeg': return 'audio/mpeg'; // or video/mpeg depending on content, usually audio/mpeg for audio files
    case '.m4a': return 'audio/m4a';
    case '.mp4': return 'video/mp4';
    case '.webm': return 'video/webm';
    default: return null;
  }
}

async function extractText(filePath: string): Promise<string> {
  const ext = path.extname(filePath).toLowerCase();

  try {
    if (ext === '.pdf') {
      const fileUrl = pathToFileURL(path.resolve(filePath)).href;
      const parser = new PDFParse({ url: fileUrl });
      await parser.load();
      const result = await parser.getText();
      return result.text;
    } else if (ext === '.docx') {
      const { value } = await mammoth.extractRawText({ path: filePath });
      return value;
    } else if (['.txt', '.md', '.csv', '.json'].includes(ext)) {
      return fs.readFileSync(filePath, 'utf-8');
    }
  } catch (error) {
    console.warn(`Could not extract text from ${filePath}:`, error);
  }

  return '';
}

function chunkText(text: string, chunkSize = 1000, overlap = 100): string[] {
  const chunks: string[] = [];
  let startIndex = 0;
  while (startIndex < text.length) {
    const endIndex = Math.min(startIndex + chunkSize, text.length);
    chunks.push(text.substring(startIndex, endIndex));
    startIndex += chunkSize - overlap;
  }
  return chunks;
}

async function ingest() {
  console.log('--- RAG Ingestion Starting ---');

  if (!fs.existsSync('./index')) fs.mkdirSync('./index');
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR);

  const files = fsExtra.readdirSync(DATA_DIR).filter((f: string) => !f.startsWith('.'));

  // A chunk can be text OR an inline binary data object
  const allChunks: { text?: string; inlineData?: { mimeType: string; data: string }; source: string }[] = [];

  for (const file of files) {
    const filePath = path.join(DATA_DIR, file);
    const ext = path.extname(filePath).toLowerCase();

    console.log(`Processing ${file}...`);

    const mimeType = getMimeType(ext);

    // Multimodal Branch (Google AI only)
    if (mimeType && !USE_OLLAMA) {
      console.log(` -> Ingesting ${file} as multimodal object via Google AI...`);
      const data = fs.readFileSync(filePath).toString('base64');
      allChunks.push({
        inlineData: { mimeType, data },
        source: file
      });
      continue; // Skip text extraction
    }

    // Un-supported Multimodal for Ollama
    if (['.png', '.jpg', '.jpeg', '.mp3', '.wav', 'mpeg'].includes(ext) && USE_OLLAMA) {
      console.log(` -> Skipping ${file}: Local Ollama embeddings do not support images/audio.`);
      continue;
    }

    // Standard Text fallback (PDFs are parsed to text here if USE_OLLAMA is true)
    const text = await extractText(filePath);
    if (text) {
      const chunks = chunkText(text);
      allChunks.push(...chunks.map((c: string) => ({ text: c, source: file })));
    }
  }

  if (allChunks.length === 0) {
    console.log('No documents found in data-sources/.');
    return;
  }

  console.log(`Generating embeddings for ${allChunks.length} chunks using ${USE_OLLAMA ? 'Ollama' : 'Google AI'}...`);

  let faissIndex: any = null;
  const allMetadata: any[] = [];

  for (let i = 0; i < allChunks.length; i++) {
    let vector: number[];

    if (USE_OLLAMA) {
      const response = await ollama.embeddings({
        model: EMBEDDING_MODEL,
        prompt: allChunks[i].text || '',
      });
      vector = response.embedding;
    } else {
      const contents = allChunks[i].inlineData
        ? [{ inlineData: allChunks[i].inlineData }]
        : [{ text: allChunks[i].text }];

      const response = await ai.models.embedContent({
        model: EMBEDDING_MODEL,
        contents,
      });
      vector = response.embeddings?.[0]?.values || [];
    }

    if (!faissIndex) {
      faissIndex = new IndexFlatL2(vector.length);
    }

    faissIndex.add(vector);
    allMetadata.push(allChunks[i]);
    process.stdout.write(`\rProgress: ${i + 1}/${allChunks.length}`);
  }

  if (faissIndex) {
    console.log('\nWriting index and metadata...');
    faissIndex.write(INDEX_PATH);
    fs.writeFileSync(METADATA_PATH, JSON.stringify(allMetadata, null, 2));
    console.log('--- Ingestion complete! ---');
  }
}

ingest().catch(console.error);
