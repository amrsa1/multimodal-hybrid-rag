# NexusGate RAG System Workflow

This document explains the step-by-step workflow of our hybrid Retrieval-Augmented Generation (RAG) architecture. The system is perfectly dynamic, allowing a seamless swap between Cloud-based Multimodal AI (Google Gemini) and Local, Privacy-first AI (Ollama).

## 🚀 1. The Ingestion Workflow (`ingest.ts`)
The ingestion pipeline is responsible for finding raw files, reading their contents, and organizing them into mathematical coordinates inside a FAISS Vector Database.

```mermaid
graph TD
    A[Raw Files in /data-sources] --> B{What type of AI?}
    
    B -- Google Gemini (Multimodal) --> C{Is Image / Audio?}
    C -- Yes --> D[Convert to Base64 InlineData]
    C -- No --> E[Extract Text & Chunk into 1000 characters]
    D --> F[Generate 3072-Dimension Vector via Gemini 2]
    E --> F
    
    B -- Ollama (Local) --> G{Is Image / Audio?}
    G -- Yes --> H[Skip & Ignore (Unsupported)]
    G -- No --> I[Extract Text via pdf-parse/mammoth]
    I --> J[Generate 768-Dimension Vector via Nomic]
    
    F --> K[(FAISS Database index.faiss)]
    J --> K
    
    K --> L[Generate metadata.json]
```

### **Ingestion Steps:**
1. **Scanning**: The script scans `data-sources/` for `.pdf`, `.md`, `.mpeg`, `.png`, etc.
2. **Processing**:
   - If using **Google**, images and audio are natively embedded using Gemini's visual models as `inlineData`. 
   - If using **Ollama**, images/audio are safely skipped, and documents/PDFs are aggressively parsed into pure text strings.
3. **Embedding**: The AI models convert the text (or multimodalities) into a mathematical array representing the semantic, logical meaning of that file. 
4. **Storage**: We save the math inside `index/faiss.index` and save a mapping reference inside `index/metadata.json`.

---

## 🧠 2. The Chat Workflow (`chat.ts`)
The chat platform acts as the bridge. It connects what the user asks to the geometry stored inside FAISS, and passes it all to the Generative AI to formulate a human-sounding response.

```mermaid
graph TD
    A[User Types Question: 'Who is Amr?'] --> B[Convert Question into Vector Coordinate]
    B --> C[FAISS Similarity Search]
    C --> D{Find Top-K Matches}
    
    D --> E[Retrieve Matching Text]
    D --> F[Retrieve Matching Base64 Images/Audio]
    
    E --> G[Build Megaprompt Box]
    F --> G
    A --> G
    
    G --> H[Send to LLM with Temp 0.3]
    H --> I[AI Overlord Types Answer in Terminal]
```

### **Chat Steps:**
1. **Safety Check**: Checks if the dimension size of the current `.env` AI matches the dimension size of the saved `faiss.index` (prevents hard crashes).
2. **Query Embedding**: Converts your terminal text question into numbers.
3. **Similarity Search**: Overlaps your question's numbers against the numbers of the documents. It mathematically pulls the `Top K = 7` closest matches.
4. **Context Building**: The script pulls the raw text and base64 images corresponding to those top 7 hits and merges them into a massive "Prompt Payload".
5. **Generation**: The payload is sent to either Gemini or the Local LLM, strictly requesting it to answer the question using **only** the attached context documents.
