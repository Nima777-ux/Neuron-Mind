import { Type } from '@google/genai';
import { generateStructuredJson } from './geminiClient.ts';

export type ProjectStack =
  | 'react-js'
  | 'react-vite-ts'
  | 'nextjs'
  | 'vue-vite'
  | 'node-express'
  | 'python-fastapi'
  | 'python-cli'
  | 'static-web';

export interface GeneratedProjectFile {
  path: string;
  content: string;
}

export interface GeneratedProjectResult {
  projectName: string;
  stack: ProjectStack;
  files: GeneratedProjectFile[];
  summary: string;
  usedAi: boolean;
  model?: string;
}

export function sanitizeProjectName(raw: string): string {
  return (
    raw
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9-_]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'my-coding-project'
  );
}

function sanitizeRelativeFilePath(rawPath: string): string | null {
  const cleaned = rawPath
    .replace(/\\/g, '/')
    .replace(/^\/+/, '')
    .trim();
  if (!cleaned || cleaned.includes('..') || cleaned.startsWith('.git/')) {
    return null;
  }
  const parts = cleaned.split('/').filter(Boolean);
  if (parts.length === 0 || parts.some((p) => p === '.' || p === '..')) {
    return null;
  }
  return parts.join('/');
}

function buildReactJsTemplate(name: string): GeneratedProjectFile[] {
  return [
    {
      path: 'package.json',
      content: JSON.stringify(
        {
          name,
          private: true,
          version: '0.1.0',
          type: 'module',
          scripts: {
            dev: 'vite',
            build: 'vite build',
            preview: 'vite preview',
          },
          dependencies: {
            react: '^19.0.0',
            'react-dom': '^19.0.0',
          },
          devDependencies: {
            '@vitejs/plugin-react': '^4.3.4',
            vite: '^6.0.0',
          },
        },
        null,
        2
      ),
    },
    {
      path: 'vite.config.js',
      content: `import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
});
`,
    },
    {
      path: 'index.html',
      content: `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${name}</title>
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="/src/main.jsx"></script>
  </body>
</html>
`,
    },
    {
      path: '.gitignore',
      content: `node_modules
dist
.env
.DS_Store
`,
    },
    {
      path: 'src/main.jsx',
      content: `import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import App from './App.jsx';

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>
);
`,
    },
    {
      path: 'src/App.jsx',
      content: `import { useState } from 'react';
import Navbar from './components/Navbar.jsx';
import ItemCard from './components/ItemCard.jsx';
import { useLocalStore } from './hooks/useLocalStore.js';
import { formatCount } from './utils/formatters.js';
import './App.css';

export default function App() {
  const [items, setItems] = useLocalStore('${name}-items', [
    { id: 1, title: 'Initialize React workspace', done: true },
    { id: 2, title: 'Customize components & styles', done: false },
  ]);
  const [input, setInput] = useState('');

  const handleAdd = (e) => {
    e.preventDefault();
    const clean = input.trim();
    if (!clean) return;
    setItems((prev) => [...prev, { id: Date.now(), title: clean, done: false }]);
    setInput('');
  };

  const toggleItem = (id) => {
    setItems((prev) =>
      prev.map((item) => (item.id === id ? { ...item, done: !item.done } : item))
    );
  };

  const removeItem = (id) => {
    setItems((prev) => prev.filter((item) => item.id !== id));
  };

  return (
    <div className="app-shell">
      <Navbar title="${name}" subtitle={formatCount(items.length, 'item')} />
      <main className="main-container">
        <form onSubmit={handleAdd} className="add-form">
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Add a new item..."
          />
          <button type="submit">Add</button>
        </form>
        <section className="card-list">
          {items.map((item) => (
            <ItemCard
              key={item.id}
              item={item}
              onToggle={() => toggleItem(item.id)}
              onRemove={() => removeItem(item.id)}
            />
          ))}
        </section>
      </main>
    </div>
  );
}
`,
    },
    {
      path: 'src/components/Navbar.jsx',
      content: `export default function Navbar({ title, subtitle }) {
  return (
    <header className="navbar">
      <div>
        <h1>{title}</h1>
        <p className="navbar-subtitle">{subtitle}</p>
      </div>
    </header>
  );
}
`,
    },
    {
      path: 'src/components/ItemCard.jsx',
      content: `export default function ItemCard({ item, onToggle, onRemove }) {
  return (
    <article className={\`item-card \${item.done ? 'is-done' : ''}\`}>
      <label className="item-check">
        <input type="checkbox" checked={item.done} onChange={onToggle} />
        <span>{item.title}</span>
      </label>
      <button type="button" className="remove-btn" onClick={onRemove}>
        Remove
      </button>
    </article>
  );
}
`,
    },
    {
      path: 'src/hooks/useLocalStore.js',
      content: `import { useEffect, useState } from 'react';

export function useLocalStore(key, initialValue) {
  const [value, setValue] = useState(() => {
    try {
      const saved = window.localStorage.getItem(key);
      return saved ? JSON.parse(saved) : initialValue;
    } catch {
      return initialValue;
    }
  });

  useEffect(() => {
    try {
      window.localStorage.setItem(key, JSON.stringify(value));
    } catch {
      // ignore storage errors
    }
  }, [key, value]);

  return [value, setValue];
}
`,
    },
    {
      path: 'src/utils/formatters.js',
      content: `export function formatCount(count, singular, plural = \`\${singular}s\`) {
  return \`\${count} \${count === 1 ? singular : plural}\`;
}
`,
    },
    {
      path: 'src/index.css',
      content: `:root {
  --bg: #f5f7fb;
  --surface: #ffffff;
  --text: #0f172a;
  --accent: #1d4ed8;
  --border: #dbe3f0;
}

* {
  box-sizing: border-box;
}

body {
  margin: 0;
  font-family: system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
  background: var(--bg);
  color: var(--text);
}
`,
    },
    {
      path: 'src/App.css',
      content: `.app-shell {
  min-height: 100vh;
}

.navbar {
  background: var(--surface);
  border-bottom: 1px solid var(--border);
  padding: 1.25rem 2rem;
}

.navbar h1 {
  margin: 0;
  font-size: 1.35rem;
}

.navbar-subtitle {
  margin: 0.25rem 0 0;
  font-size: 0.85rem;
  color: #475569;
}

.main-container {
  max-width: 720px;
  margin: 2rem auto;
  padding: 0 1rem;
  display: flex;
  flex-direction: column;
  gap: 1rem;
}

.add-form {
  display: flex;
  gap: 0.5rem;
}

.add-form input {
  flex: 1;
  padding: 0.65rem 0.9rem;
  border: 1px solid var(--border);
  border-radius: 0.5rem;
  font-size: 0.95rem;
}

.add-form button {
  padding: 0.65rem 1.25rem;
  background: var(--accent);
  color: white;
  border: none;
  border-radius: 0.5rem;
  font-weight: 600;
  cursor: pointer;
}

.card-list {
  display: flex;
  flex-direction: column;
  gap: 0.6rem;
}

.item-card {
  display: flex;
  align-items: center;
  justify-content: space-between;
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 0.65rem;
  padding: 0.85rem 1rem;
}

.item-card.is-done span {
  text-decoration: line-through;
  opacity: 0.6;
}

.item-check {
  display: flex;
  align-items: center;
  gap: 0.65rem;
  cursor: pointer;
}

.remove-btn {
  background: transparent;
  border: 1px solid #fecaca;
  color: #b91c1c;
  padding: 0.35rem 0.7rem;
  border-radius: 0.4rem;
  cursor: pointer;
}
`,
    },
    {
      path: 'README.md',
      content: `# ${name}

Complete React + Vite (.jsx / .css / .js) application generated by Neuron Mind Project Builder.

## Getting Started in VS Code
\`\`\`bash
npm install
npm run dev
\`\`\`
`,
    },
  ];
}

function buildReactTsTemplate(name: string): GeneratedProjectFile[] {
  return [
    {
      path: 'package.json',
      content: JSON.stringify(
        {
          name,
          private: true,
          version: '0.1.0',
          type: 'module',
          scripts: {
            dev: 'vite',
            build: 'tsc -b && vite build',
            preview: 'vite preview',
          },
          dependencies: {
            react: '^19.0.0',
            'react-dom': '^19.0.0',
          },
          devDependencies: {
            '@types/react': '^19.0.0',
            '@types/react-dom': '^19.0.0',
            '@vitejs/plugin-react': '^4.3.4',
            typescript: '^5.7.0',
            vite: '^6.0.0',
          },
        },
        null,
        2
      ),
    },
    {
      path: 'tsconfig.json',
      content: JSON.stringify(
        {
          compilerOptions: {
            target: 'ES2022',
            useDefineForClassFields: true,
            lib: ['ES2022', 'DOM', 'DOM.Iterable'],
            module: 'ESNext',
            skipLibCheck: true,
            moduleResolution: 'bundler',
            jsx: 'react-jsx',
            strict: true,
            noEmit: true,
          },
          include: ['src'],
        },
        null,
        2
      ),
    },
    {
      path: 'vite.config.ts',
      content: `import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
});
`,
    },
    {
      path: 'index.html',
      content: `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${name}</title>
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="/src/main.tsx"></script>
  </body>
</html>
`,
    },
    {
      path: 'src/types/app.ts',
      content: `export interface WorkspaceNote {
  id: string;
  title: string;
  completed: boolean;
}
`,
    },
    {
      path: 'src/components/Header.tsx',
      content: `interface HeaderProps {
  title: string;
  count: number;
}

export function Header({ title, count }: HeaderProps) {
  return (
    <header className="header">
      <h1>{title}</h1>
      <span className="badge">{count} items</span>
    </header>
  );
}
`,
    },
    {
      path: 'src/App.tsx',
      content: `import { useState, type FormEvent } from 'react';
import { Header } from './components/Header';
import type { WorkspaceNote } from './types/app';
import './App.css';

export default function App() {
  const [notes, setNotes] = useState<WorkspaceNote[]>([
    { id: '1', title: 'Configure Vite + React + TypeScript', completed: true },
  ]);
  const [text, setText] = useState('');

  const addNote = (e: FormEvent) => {
    e.preventDefault();
    if (!text.trim()) return;
    setNotes((prev) => [
      ...prev,
      { id: String(Date.now()), title: text.trim(), completed: false },
    ]);
    setText('');
  };

  return (
    <div className="container">
      <Header title="${name}" count={notes.length} />
      <form onSubmit={addNote} className="row">
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Write a task..."
        />
        <button type="submit">Add</button>
      </form>
      <ul className="list">
        {notes.map((n) => (
          <li key={n.id}>{n.title}</li>
        ))}
      </ul>
    </div>
  );
}
`,
    },
    {
      path: 'src/main.tsx',
      content: `import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
`,
    },
    {
      path: 'src/App.css',
      content: `body { font-family: system-ui, sans-serif; margin: 0; background: #f8fafc; color: #0f172a; }
.container { max-width: 700px; margin: 2rem auto; padding: 1.5rem; background: #fff; border-radius: 12px; border: 1px solid #e2e8f0; }
.header { display: flex; justify-content: space-between; align-items: center; margin-bottom: 1rem; }
.badge { font-size: 0.8rem; background: #eff6ff; color: #1d4ed8; padding: 0.25rem 0.6rem; border-radius: 6px; }
.row { display: flex; gap: 0.5rem; margin-bottom: 1rem; }
.row input { flex: 1; padding: 0.6rem; border: 1px solid #cbd5e1; border-radius: 8px; }
.row button { padding: 0.6rem 1rem; background: #1d4ed8; color: #fff; border: 0; border-radius: 8px; cursor: pointer; }
.list { padding-left: 1.25rem; line-height: 1.8; }
`,
    },
    {
      path: 'README.md',
      content: `# ${name}\n\nReact + Vite + TypeScript project.\n\n\`\`\`bash\nnpm install\nnpm run dev\n\`\`\`\n`,
    },
  ];
}

function buildNextJsTemplate(name: string): GeneratedProjectFile[] {
  return [
    {
      path: 'package.json',
      content: JSON.stringify(
        {
          name,
          version: '0.1.0',
          private: true,
          scripts: {
            dev: 'next dev',
            build: 'next build',
            start: 'next start',
          },
          dependencies: {
            next: '^15.0.0',
            react: '^19.0.0',
            'react-dom': '^19.0.0',
          },
        },
        null,
        2
      ),
    },
    {
      path: 'next.config.mjs',
      content: `/** @type {import('next').NextConfig} */
const nextConfig = {};
export default nextConfig;
`,
    },
    {
      path: 'src/app/layout.jsx',
      content: `import './globals.css';

export const metadata = {
  title: '${name}',
  description: 'Generated Next.js App Router project',
};

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
`,
    },
    {
      path: 'src/app/page.jsx',
      content: `import HeroCard from '../components/HeroCard';

export default function HomePage() {
  return (
    <main className="page-wrap">
      <HeroCard projectName="${name}" />
    </main>
  );
}
`,
    },
    {
      path: 'src/components/HeroCard.jsx',
      content: `export default function HeroCard({ projectName }) {
  return (
    <section className="hero-card">
      <h1>{projectName}</h1>
      <p>Ready for Next.js App Router development in VS Code.</p>
    </section>
  );
}
`,
    },
    {
      path: 'src/app/globals.css',
      content: `body { margin: 0; font-family: system-ui, sans-serif; background: #f3f6fb; color: #0b1b3b; }
.page-wrap { min-height: 100vh; display: grid; place-items: center; padding: 1.5rem; }
.hero-card { background: #fff; padding: 2rem; border-radius: 14px; border: 1px solid #dbe3f0; max-width: 560px; }
`,
    },
    {
      path: 'README.md',
      content: `# ${name}\n\nNext.js App Router project.\n\n\`\`\`bash\nnpm install\nnpm run dev\n\`\`\`\n`,
    },
  ];
}

function buildVueTemplate(name: string): GeneratedProjectFile[] {
  return [
    {
      path: 'package.json',
      content: JSON.stringify(
        {
          name,
          version: '0.1.0',
          private: true,
          type: 'module',
          scripts: { dev: 'vite', build: 'vite build' },
          dependencies: { vue: '^3.5.0' },
          devDependencies: { '@vitejs/plugin-vue': '^5.2.0', vite: '^6.0.0' },
        },
        null,
        2
      ),
    },
    {
      path: 'vite.config.js',
      content: `import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';

export default defineConfig({ plugins: [vue()] });
`,
    },
    {
      path: 'index.html',
      content: `<!doctype html>
<html lang="en">
  <head><meta charset="UTF-8" /><title>${name}</title></head>
  <body><div id="app"></div><script type="module" src="/src/main.js"></script></body>
</html>
`,
    },
    {
      path: 'src/main.js',
      content: `import { createApp } from 'vue';
import './style.css';
import App from './App.vue';

createApp(App).mount('#app');
`,
    },
    {
      path: 'src/App.vue',
      content: `<script setup>
import { ref } from 'vue';
import StatsPanel from './components/StatsPanel.vue';

const count = ref(1);
</script>

<template>
  <main class="wrap">
    <h1>${name}</h1>
    <StatsPanel :count="count" @increment="count++" />
  </main>
</template>
`,
    },
    {
      path: 'src/components/StatsPanel.vue',
      content: `<script setup>
defineProps({ count: Number });
defineEmits(['increment']);
</script>

<template>
  <div class="panel">
    <p>Counter: {{ count }}</p>
    <button @click="$emit('increment')">Increment</button>
  </div>
</template>
`,
    },
    {
      path: 'src/style.css',
      content: `body { font-family: system-ui, sans-serif; margin: 2rem; background: #f8fafd; color: #0b1b3b; }
.panel { background: #fff; border: 1px solid #cbd5e1; border-radius: 10px; padding: 1rem; display: inline-block; }
`,
    },
    {
      path: 'README.md',
      content: `# ${name}\n\nVue 3 + Vite starter project.\n`,
    },
  ];
}

function buildNodeExpressTemplate(name: string): GeneratedProjectFile[] {
  return [
    {
      path: 'package.json',
      content: JSON.stringify(
        {
          name,
          version: '0.1.0',
          type: 'module',
          scripts: {
            dev: 'node --watch src/server.js',
            start: 'node src/server.js',
          },
          dependencies: {
            express: '^4.21.0',
            cors: '^2.8.5',
            dotenv: '^16.4.5',
          },
        },
        null,
        2
      ),
    },
    {
      path: '.env.example',
      content: `PORT=4000\nNODE_ENV=development\n`,
    },
    {
      path: 'src/server.js',
      content: `import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import itemsRouter from './routes/items.js';
import { errorHandler } from './middleware/errorHandler.js';

const app = express();
const port = Number(process.env.PORT || 4000);

app.use(cors());
app.use(express.json());

app.get('/health', (_req, res) => {
  res.json({ ok: true, service: '${name}' });
});

app.use('/api/items', itemsRouter);
app.use(errorHandler);

app.listen(port, () => {
  console.log(\`${name} listening on http://localhost:\${port}\`);
});
`,
    },
    {
      path: 'src/routes/items.js',
      content: `import { Router } from 'express';

const router = Router();
const items = [{ id: 1, title: 'Sample item' }];

router.get('/', (_req, res) => {
  res.json({ items });
});

router.post('/', (req, res) => {
  const title = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
  if (!title) {
    return res.status(400).json({ error: 'title is required' });
  }
  const created = { id: Date.now(), title };
  items.push(created);
  return res.status(201).json({ item: created });
});

export default router;
`,
    },
    {
      path: 'src/middleware/errorHandler.js',
      content: `export function errorHandler(err, _req, res, _next) {
  console.error(err);
  res.status(500).json({ error: err?.message || 'Internal Server Error' });
}
`,
    },
    {
      path: 'README.md',
      content: `# ${name}\n\nNode.js + Express REST API.\n\n\`\`\`bash\nnpm install\nnpm run dev\n\`\`\`\n`,
    },
  ];
}

function buildPythonFastApiTemplate(name: string): GeneratedProjectFile[] {
  return [
    {
      path: 'requirements.txt',
      content: `fastapi>=0.115.0
uvicorn[standard]>=0.32.0
pydantic>=2.9.0
pytest>=8.3.0
`,
    },
    { path: 'app/__init__.py', content: '' },
    {
      path: 'app/schemas.py',
      content: `from pydantic import BaseModel

class ItemCreate(BaseModel):
    title: str
    done: bool = False

class ItemOut(ItemCreate):
    id: int
`,
    },
    {
      path: 'app/routes/items.py',
      content: `from fastapi import APIRouter
from app.schemas import ItemCreate, ItemOut

router = APIRouter(prefix="/items", tags=["items"])
_STORE: list[ItemOut] = [ItemOut(id=1, title="First item", done=False)]

@router.get("/", response_model=list[ItemOut])
def list_items() -> list[ItemOut]:
    return _STORE

@router.post("/", response_model=ItemOut)
def create_item(payload: ItemCreate) -> ItemOut:
    item = ItemOut(id=len(_STORE) + 1, **payload.model_dump())
    _STORE.append(item)
    return item
`,
    },
    {
      path: 'app/main.py',
      content: `from fastapi import FastAPI
from app.routes.items import router as items_router

app = FastAPI(title="${name}")
app.include_router(items_router)

@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok", "service": "${name}"}
`,
    },
    {
      path: 'tests/test_app.py',
      content: `from app.main import health

def test_health() -> None:
    res = health()
    assert res["status"] == "ok"
`,
    },
    {
      path: 'README.md',
      content: `# ${name}\n\nPython FastAPI project.\n\n\`\`\`bash\npip install -r requirements.txt\nuvicorn app.main:app --reload\n\`\`\`\n`,
    },
  ];
}

function buildPythonCliTemplate(name: string): GeneratedProjectFile[] {
  return [
    {
      path: 'pyproject.toml',
      content: `[project]
name = "${name}"
version = "0.1.0"
requires-python = ">=3.10"
`,
    },
    { path: 'requirements.txt', content: `pytest>=8.3.0\n` },
    { path: 'src/__init__.py', content: '' },
    {
      path: 'src/core.py',
      content: `def greet(target: str) -> str:
    return f"Hello, {target}! Welcome to ${name}."
`,
    },
    {
      path: 'src/cli.py',
      content: `import argparse
from src.core import greet

def main() -> None:
    parser = argparse.ArgumentParser(description="${name} CLI")
    parser.add_argument("--name", default="Developer", help="Name to greet")
    args = parser.parse_args()
    print(greet(args.name))

if __name__ == "__main__":
    main()
`,
    },
    {
      path: 'tests/test_cli.py',
      content: `from src.core import greet

def test_greet() -> None:
    assert "Developer" in greet("Developer")
`,
    },
    {
      path: 'README.md',
      content: `# ${name}\n\nPython CLI project.\n\n\`\`\`bash\npython -m src.cli --name World\n\`\`\`\n`,
    },
  ];
}

function buildStaticWebTemplate(name: string): GeneratedProjectFile[] {
  return [
    {
      path: 'index.html',
      content: `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${name}</title>
    <link rel="stylesheet" href="css/styles.css" />
  </head>
  <body>
    <main class="shell">
      <h1>${name}</h1>
      <p id="status">Interactive HTML / CSS / JavaScript workspace ready.</p>
      <button id="actionBtn" type="button">Run Action</button>
    </main>
    <script type="module" src="js/main.js"></script>
  </body>
</html>
`,
    },
    {
      path: 'css/styles.css',
      content: `body { margin: 0; font-family: system-ui, sans-serif; background: #f3f6fb; color: #0b1b3b; }
.shell { max-width: 720px; margin: 3rem auto; padding: 2rem; background: #fff; border-radius: 12px; border: 1px solid #dbe3f0; }
button { background: #102a5c; color: #fff; border: 0; padding: 0.65rem 1.2rem; border-radius: 8px; cursor: pointer; }
`,
    },
    {
      path: 'js/state.js',
      content: `export const state = { clicks: 0 };
`,
    },
    {
      path: 'js/main.js',
      content: `import { state } from './state.js';

const btn = document.getElementById('actionBtn');
const status = document.getElementById('status');

btn?.addEventListener('click', () => {
  state.clicks += 1;
  if (status) status.textContent = \`Button clicked \${state.clicks} time(s).\`;
});
`,
    },
    {
      path: 'README.md',
      content: `# ${name}\n\nStatic HTML / CSS / JS multi-folder project.\n`,
    },
  ];
}

export function buildTemplateProject(
  rawName: string,
  stack: ProjectStack
): GeneratedProjectResult {
  const projectName = sanitizeProjectName(rawName);
  let files: GeneratedProjectFile[];
  switch (stack) {
    case 'react-js':
      files = buildReactJsTemplate(projectName);
      break;
    case 'react-vite-ts':
      files = buildReactTsTemplate(projectName);
      break;
    case 'nextjs':
      files = buildNextJsTemplate(projectName);
      break;
    case 'vue-vite':
      files = buildVueTemplate(projectName);
      break;
    case 'node-express':
      files = buildNodeExpressTemplate(projectName);
      break;
    case 'python-fastapi':
      files = buildPythonFastApiTemplate(projectName);
      break;
    case 'python-cli':
      files = buildPythonCliTemplate(projectName);
      break;
    case 'static-web':
    default:
      files = buildStaticWebTemplate(projectName);
      break;
  }

  return {
    projectName,
    stack,
    files,
    summary: `Built complete ${stack} project "${projectName}" (${files.length} files).`,
    usedAi: false,
  };
}

export async function generateCodingProject(input: {
  projectName: string;
  stack: ProjectStack;
  prompt?: string;
  useAi?: boolean;
}): Promise<GeneratedProjectResult> {
  const cleanName = sanitizeProjectName(input.projectName);
  const promptText = input.prompt?.trim() ?? '';
  const baseline = buildTemplateProject(cleanName, input.stack);

  if (!input.useAi || !promptText) {
    return baseline;
  }

  const stackFocus: Record<ProjectStack, string> = {
    'react-js': 'React + Vite JavaScript source files (src/App.jsx, src/App.css, and 2-4 modular src/components/*.jsx or src/utils/*.js files)',
    'react-vite-ts': 'React + Vite TypeScript source files (src/App.tsx, src/App.css, and 2-4 modular src/components/*.tsx or src/types/*.ts files)',
    nextjs: 'Next.js App Router JavaScript files (src/app/page.jsx, src/app/globals.css, and 2-3 src/components/*.jsx files)',
    'vue-vite': 'Vue 3 + Vite source files (src/App.vue, src/style.css, and 2-3 src/components/*.vue files)',
    'node-express': 'Node.js + Express ESM API source files (src/server.js and 2-3 modular src/routes/*.js files)',
    'python-fastapi': 'Python FastAPI source files (app/main.py, app/schemas.py, and 1-2 app/routes/*.py files)',
    'python-cli': 'Python CLI source files (src/cli.py, src/core.py, and tests/test_cli.py)',
    'static-web': 'Modern HTML5/CSS3/JS files (index.html, css/styles.css, js/main.js)',
  };

  const systemInstruction = `You are a senior software engineer creating clean, working source code for a VS Code project named "${cleanName}".
Baseline project files (package.json, vite/next config, .gitignore, README.md, entrypoints) are ALREADY generated for you.
Focus ONLY on writing 3 to 6 core application files for ${stackFocus[input.stack]}.
Rules:
1. Write clean, complete, directly runnable code without TODO placeholders.
2. Keep files concise and well-structured so the response finishes quickly.
3. Return ONLY valid JSON matching the schema.`;

  const { data, model } = await generateStructuredJson<{
    summary?: string;
    files?: Array<{ path?: string; content?: string }>;
  }>({
    systemInstruction,
    userPrompt: `Project: ${cleanName}\nStack: ${input.stack}\nRequirements: ${promptText}`,
    deadlineMs: 42000,
    responseSchema: {
      type: Type.OBJECT,
      properties: {
        summary: { type: Type.STRING, description: 'Short 1-sentence summary of the app.' },
        files: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              path: { type: Type.STRING, description: 'Relative path such as src/App.jsx' },
              content: { type: Type.STRING, description: 'Complete file source code.' },
            },
            required: ['path', 'content'],
          },
        },
      },
      required: ['summary', 'files'],
    },
  });

  const mergedMap = new Map<string, string>();
  for (const baseFile of baseline.files) {
    mergedMap.set(baseFile.path, baseFile.content);
  }

  let aiFileCount = 0;
  for (const entry of data.files ?? []) {
    if (typeof entry?.path !== 'string' || typeof entry?.content !== 'string') continue;
    const rel = sanitizeRelativeFilePath(entry.path);
    if (!rel || !entry.content.trim()) continue;
    mergedMap.set(rel, entry.content);
    aiFileCount += 1;
  }

  if (aiFileCount === 0) {
    return baseline;
  }

  const validFiles: GeneratedProjectFile[] = Array.from(mergedMap.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([filePath, content]) => ({ path: filePath, content }));

  return {
    projectName: cleanName,
    stack: input.stack,
    files: validFiles,
    summary:
      typeof data.summary === 'string' && data.summary.trim()
        ? data.summary.trim()
        : `Generated ${cleanName} (${validFiles.length} files)`,
    usedAi: true,
    model,
  };
}
