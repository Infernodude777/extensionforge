# ExtensionForge

Build Chrome Extensions locally using Gemma 4 via Ollama or LM Studio. All LLM calls happen in your browser -- your prompts never leave your machine.

## Quick Start

### Prerequisites

- [Node.js](https://nodejs.org/) 20+
- [Ollama](https://ollama.com/) or [LM Studio](https://lmstudio.ai/)

### 1. Pull a Gemma 4 model

```bash
# Pick one (e4b recommended):
ollama pull gemma4:e4b    # 6-8 GB VRAM, best value
ollama pull gemma4:e2b    # 4-6 GB VRAM, fastest
ollama pull gemma4:26b    # 8-12 GB VRAM, MoE
ollama pull gemma4:31b    # 16-20 GB VRAM, highest quality
```

### 2. Clone and run

```bash
git clone https://github.com/YOUR_USERNAME/extensionforge.git
cd extensionforge
npm install
npm run dev
```

Open [http://localhost:5000](http://localhost:5000) in your browser.

### 3. Build an extension

1. ExtensionForge auto-detects your running Ollama/LM Studio
2. Select a Gemma 4 model
3. Describe your extension idea
4. Click **Generate Extension**
5. Download the `.zip` and load it in `chrome://extensions` (Developer mode)

## Why local?

ExtensionForge runs entirely on `localhost`. The deployed web version on `pplx.app` **cannot** reach your local Ollama because browsers block `fetch()` from a remote HTTPS page to `localhost`. Running locally solves this.

## Features

- **4-tab UI**: Build, History, Guide, Benchmark
- **Full pipeline**: Spec → Code → Validate → Repair → Package
- **8 starter templates**: Dark Mode, Tab Manager, Clipboard Manager, etc.
- **AI-powered improve**: Refine generated extensions with natural language
- **Model benchmarking**: Compare Gemma 4 variants head-to-head
- **Validation engine**: CSP, MV3 compliance, cross-file permission checks
- **Auto-repair loop**: LLM fixes its own validation errors (up to 3 attempts)
- **Install guide**: Step-by-step Chrome loading instructions built in
- **Advanced settings**: Temperature, max tokens, repair attempts

## Scripts

| Command | Description |
|---------|-------------|
| `npm run dev` | Start dev server (hot reload) on port 5000 |
| `npm run build` | Production build to `dist/` |
| `npm start` | Serve production build |
| `npm run check` | TypeScript type check |
| `npm run db:push` | Push DB schema (auto on first run) |

## Architecture

```
client/           React + Tailwind + shadcn/ui
  src/
    lib/llm.ts    Client-side LLM calls (browser → localhost Ollama)
    lib/constants.ts  Types, scoring, formatters
    lib/storage.ts    localStorage wrapper with fallback
    pages/home.tsx    Main UI (Build, History, Guide, Benchmark)
server/           Express backend
  routes.ts       REST API for extension CRUD + zip download
  storage.ts      Drizzle ORM (SQLite)
  index.ts        Server entry point
shared/
  schema.ts       DB schema + Gemma 4 model definitions
```

**Key design decision**: All LLM calls (`/v1/chat/completions`, `/v1/models`) happen client-side in the browser via `fetch()`. The Express backend only handles DB persistence and zip downloads. This means the app **must** run on the same machine as Ollama/LM Studio.

## Docker (optional)

```bash
docker build -t extensionforge .
docker run -p 5000:5000 --network host extensionforge
```

> `--network host` is required so the container's browser-served JS can still reach `localhost:11434` on the host.

## Tech Stack

- React 18, Tailwind CSS, shadcn/ui, Lucide icons
- Express 5, Drizzle ORM, SQLite (better-sqlite3)
- Vite 7, TypeScript, JSZip
- Ollama / LM Studio (OpenAI-compatible API)

## License

MIT
