# X-Pilot Agentic Server

AI Agentic Server Foundation for the X-Pilot Vocational Education Platform.

## Architecture

- **LangGraph.js** -- Core agent orchestration (graphs, state, checkpoints, parallel tasks)
- **OpenClaw-inspired agent structure** -- Folder-based agents with `.md` prompt files, per-agent memory/skills
- **Self-evolution system** -- Reflection, memory consolidation, skill crystallization
- **Declarative Pipeline** -- Multi-agent orchestration via YAML config (deterministic flow + creative reasoning)
- **Multi-tenancy & Workspace** -- Tenant/user isolation with per-session artifact management
- **Parallel execution** -- Sub-agent spawning, concurrent task processing, fan-out patterns
- **REST/WebSocket API** -- Core agent API + business domain routes

## Quick Start

```bash
# Install dependencies
npm install

# Copy environment file and configure API keys
cp .env.example .env

# Development
npm run dev

# Build and run
npm run build
npm start

# Run tests
npm test
```

## Project Structure

```
x-pilot-agentic-server/
├── agents/                  # Agent definitions (folder-per-agent)
│   ├── _template/           # Template for creating new agents
│   ├── orchestrator/        # Built-in orchestrator agent
│   └── teaching-resource-generator/  # Teaching resource generation agent
├── config/
│   └── default.yaml         # Runtime configuration
├── data/                    # Runtime data (tenant-isolated)
│   └── tenants/<id>/        # Per-tenant storage
│       ├── agents/<name>/memory/  # Agent memory files
│       └── users/<id>/workspaces/ # Session workspace artifacts
├── src/
│   ├── api/                 # Fastify REST/WebSocket API
│   │   ├── routes/          # Core routes + business domain routes
│   │   └── middleware/      # Auth (tenant/user extraction)
│   ├── core/                # Agent registry, graph, runtime, workspace, sub-agent manager
│   ├── evolution/           # Self-reflection, evolution, heartbeat, skill crystallization
│   ├── llm/                 # LLM provider abstraction and model routing
│   ├── memory/              # 3-layer memory system (working, daily, long-term)
│   ├── skills/              # Skill loader, registry, built-in skills
│   ├── tools/               # Tool registry, executor, built-in tools
│   └── utils/               # Logger, config, markdown parser, template parser
└── tests/
```

## Agent Folder Structure

Each agent is a self-contained folder under `agents/`:

| File | Purpose |
|------|---------|
| `IDENTITY.md` | Name, role, personality |
| `SOUL.md` | Core values (CORE) and evolvable behaviors (MUTABLE) |
| `MISSION.md` | Objectives and success criteria |
| `TOOLS.md` | Tool usage guidelines |
| `BOOTSTRAP.md` | First-run initialization (optional) |
| `HEARTBEAT.md` | Periodic maintenance behavior (optional) |
| `agent.config.yaml` | Model, concurrency, timeout, pipeline, outputFormat settings |
| `memory/MEMORY.md` | Persistent long-term memory |
| `skills/*.md` | Reusable behavioral patterns (optional) |

## API Endpoints

### Core Agent API

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/api/health` | Health check |
| `GET` | `/api/agents` | List all agents |
| `GET` | `/api/agents/:name` | Agent details |
| `POST` | `/api/agents/:name/invoke` | Execute agent (blocking) |
| `POST` | `/api/agents/:name/stream` | Execute agent (SSE streaming) |
| `POST` | `/api/agents` | Create new agent at runtime |
| `POST` | `/api/agents/:name/reload` | Reload agent from disk |
| `GET` | `/api/agents/:name/memory` | Query agent memory |
| `POST` | `/api/agents/:name/memory` | Write to agent memory |
| `GET` | `/api/tasks/:id` | Get task status |
| `GET` | `/api/tasks` | List tasks |
| `WS` | `/ws/agents/:name` | Bidirectional WebSocket streaming |

### Business Domain API

| Method | Path | Description |
|--------|------|-------------|
| `POST` | `/api/business/teaching-resource/upload-template` | Upload & parse Word template (.docx) |
| `POST` | `/api/business/teaching-resource/generate` | Generate teaching resource (blocking) |
| `POST` | `/api/business/teaching-resource/generate-stream` | Generate teaching resource (SSE streaming) |

## Key Capabilities

### Self-Evolution
- Post-task reflection with structured lesson extraction
- Memory consolidation (daily logs -> long-term memory)
- Skill crystallization (repeated patterns -> reusable skills)
- Evolution proposals with human approval gates

### Declarative Pipeline
- Multi-agent orchestration via `pipeline` config in `agent.config.yaml`
- Step dependencies, parallel fan-out, optional steps
- Deterministic flow control with creative reasoning inside each step

### Parallel Execution
- Sub-agent spawning via `spawn_sub_agent` tool
- Batch parallel execution via `spawn_parallel_agents` tool
- Concurrent task execution with `p-queue`
- Result aggregation across parallel sub-agents

### Built-in Tools

| Tool | Description |
|------|-------------|
| `code_executor` | Execute TypeScript/Python code |
| `http_request` | HTTP requests |
| `file_read` / `file_write` / `file_list` | File operations |
| `shell` | Shell commands |
| `spawn_sub_agent` | Delegate task to another agent |
| `spawn_parallel_agents` | Batch-spawn multiple sub-agents in parallel |
| `knowledge_search` | Search knowledge base (hybrid: vector + keyword) |
| `workspace_write` / `workspace_read` / `workspace_list` | Session workspace artifact management |
| `image_generate` | AI image generation |
| `event_emit` | Emit events to the event bus |
| `create_agent` | Create new agents at runtime |

## Configuration

See `config/default.yaml` for all options. Environment variables in `.env` override config values.
