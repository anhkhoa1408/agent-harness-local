# Agent Harness

Agent Harness is a local agent orchestrator. It runs on your machine and uses an AI coding agent to complete tasks in a Git repository: write code, run tests, review changes, and create a commit or a GitHub pull request. Each task runs on its own branch and worktree. A plan must be approved before any code is changed.

Today the harness runs tasks through **Codex CLI**. A **provider router** that adds **Claude CLI** as a second provider is designed but not implemented yet. See [Provider router (planned)](#provider-router-planned).

## Getting started

### Run directly on your machine

Requirements:

- Node.js `>=24.18.0 <25` (see [`.nvmrc`](.nvmrc))
- npm, Git, and [GitHub CLI](https://cli.github.com/) (`gh`) for GitHub delivery
- Codex CLI with `app-server` and native subagents support. The version tested on macOS is `codex-cli 0.159.0-alpha.12.1`, the same version pinned in the [Dockerfile](Dockerfile).

```sh
nvm use
npm ci
codex login
npm run dev
```

Open [http://127.0.0.1:3000](http://127.0.0.1:3000) to use the dashboard. `npm run dev` starts both the dashboard and the worker that processes tasks. Press `Ctrl+C` to stop.

To run the dashboard and the worker separately, use `npm run web` and `npm run worker`.

### Run with Docker

The Docker setup in [`docker-compose.yml`](docker-compose.yml) expects:

- Docker Desktop on macOS, and Docker Compose 2.22.0 or later
- Docker Desktop's SSH agent, with the key for your Git remote loaded (for example `ssh-add ~/.ssh/id_ed25519`)
- A `~/.ssh/known_hosts` file that contains the host of your Git remote

The repositories folder defaults to `~/Documents/Personal`. Set `HARNESS_REPOS_DIR` to use a different folder. It is mounted at `/repos` in the container.

```sh
docker compose up -d --build
```

To rebuild automatically when code changes:

```sh
docker compose up --build --watch
```

Open [http://127.0.0.1:3000](http://127.0.0.1:3000) and log in to Codex. Inside Docker, register repositories by their `/repos/...` path. For example, `~/Documents/Personal/my-app` on your machine is `/repos/my-app` in the container.

Use `docker compose logs -f` to view logs and `docker compose down` to stop. Stopping keeps your data in the volumes.

The image includes Node.js, Python, Git, and GitHub CLI. If a repository needs Java or another runtime, add it to the image. See [config/README.md](config/README.md) for the sandbox and SSH setup.

## Create your first task

![Task creation form on the dashboard](docs/images/create-task.png)

Approval modes:

- **Ask for permission when needed**: the harness asks for confirmation each time the agent needs extra permission.
- **Auto after plan approval**: the agent runs without permission prompts. Sandbox limits still apply.

Both modes require plan approval before the task runs.

To receive permission requests as notifications, click **Enable notifications** at the top of the workspace and grant notification permission in the browser. When the agent needs permission, the browser shows a notification. Click it to open the waiting task, then choose **Allow / Deny**.

Keep at least one Harness tab open in a desktop browser that supports the Notifications API and Web Locks. If the browser blocks notifications, you can still approve permissions on the dashboard. Notifications apply only to execution permission requests, not to plan approval.

## How a task runs

```mermaid
flowchart TD
  A[Read repo and clarify request] --> B[Write plan]
  B --> C[User approves plan]
  C --> D[Prepare dedicated worktree]
  D --> E[Write code and tests]
  E --> F[Run checks]
  F -->|Pass| G[Independent review]
  F -->|Fail| H[Repair]
  G -->|Changes needed| H
  H --> F
  G -->|Pass| I[Commit and report locally or open GitHub PR]
```

If the request, scope, or remote base changes, the plan must be approved again. When tests or review do not pass, the harness keeps repairing. The number of repair rounds is not limited. A task stops when it needs more information or execution permission, when quota runs out, when a runtime error occurs, or when the environment is missing something. The dashboard shows the stop reason. You can pause or cancel a running task.

## Who does each step?

The worker coordinates the stages, runs the checks, and creates the commit or PR. Each task has a parent agent that delegates work to subagents. Each AI turn uses a new subagent that receives only the context for that turn, not the parent agent's full history. A separate subagent performs the review with read-only access to the code.

Subagents receive two kinds of instructions: a **profile** defines the role, and a **skill** defines how to do the work. Each turn runs one subagent, even when several instructions are loaded.

| Stage       | Who does it?                                | Work                                                              |
| ----------- | ------------------------------------------- | ----------------------------------------------------------------- |
| `discover`  | Subagent reads the repo                     | Identify stack, conventions, and check commands                   |
| `analyze`   | Subagent analyst + grilling skill           | Clarify the request and open questions                            |
| `plan`      | Subagent planner + writing-plans skill      | Define change scope, acceptance criteria, and test plan           |
| `prepare`   | Worker; subagent when there is a conflict   | Create the worktree and sync with the remote base                 |
| `implement` | Stack-specific subagent + TDD               | Write code and tests within the approved scope                    |
| `verify`    | Runner; subagent if UI screenshots are used | Run tests and checks; view UI screenshots if the plan requires it |
| `review`    | Reviewer subagent, read-only                | Check that code and tests satisfy the plan                        |
| `repair`    | Debugger subagent + TDD                     | Fix test failures or issues found by the reviewer                 |
| `deliver`   | Worker                                      | Final check, then commit/report or open PR                        |

Profiles and skills for each stage are documented in [agents/README.md](agents/README.md) and [skills/README.md](skills/README.md).

## Provider router (planned)

The next step is a provider router that chooses the provider and model for each stage:

- **Providers:** Claude CLI and Codex CLI.
- **Model tiers:** a strong tier (Opus for Claude, `gpt-6-astra` for Codex) and a standard tier (Sonnet for Claude, `gpt-6-luna` for Codex).
- **Default roles:** Claude handles discover, analyze, plan, implement, and repair. Codex handles review, the image read during verify, and conflict resolution during prepare. The reviewer always uses a different provider from the writer.
- **Fallback:** the provider is resolved once when a run starts. There is no switch between phases.
- **Claude CLI contract:** recorded for Claude CLI 2.1.319 in [docs/verification/2026-12-12-claude-cli.md](docs/verification/2026-12-12-claude-cli.md).

Status: the design is approved and the implementation plan is written. The router code is not in `src/` yet.

- [Provider router design](docs/superpowers/specs/2026-12-12-provider-router-design.md)
- [Provider router implementation plan](docs/superpowers/plans/2026-12-12-provider-router.md)

## Limits

- The harness runs locally and processes one task at a time. It does not merge or deploy.
- Checks required by the plan and review must pass before delivery. Tests outside the task scope may be skipped, but the report must say which ones were skipped.
- Data is stored in `.harness/` when running directly, or in Docker volumes when running with Docker.

## Stories

When you create a task, enable **Split into stories to choose** so the planner proposes stories. Each story has a target result, acceptance criteria, dependencies, and a point value (1, 2, 3, 5, or 8). Points measure complexity and uncertainty. They are not converted to tokens or quota percentages. Select a story together with all stories it depends on, then approve the plan.

- **Separate PR per story:** each story has its own task and branch, delivered through GitHub or locally, as chosen for the feature. A dependent story runs only after the previous story's commit is integrated into the target branch. The harness does not merge. If the base changes, the child task's new plan must be approved. If the harness cannot confirm integration after a squash or rebase through commit ancestry, the task stops for manual action.
- **One PR for the whole feature:** stories share one branch. Each story must pass tests and review before its commit or checkpoint is saved. After the last story, the harness checks the full selected scope on the final snapshot before it creates the PR or the local delivery.

By default the harness stops after each story. Click **Continue** to run the next story. When **Automatically continue selected stories** is enabled, the harness still checks dependencies, permission approvals, tests, and review before each next story. The feature page shows progress, checkpoints, and links to child tasks or PRs. When a task is paused or quota runs out, the harness keeps the completed checkpoints. Resume continues from the last checkpoint and does not rerun completed stories. Splitting a feature into stories reduces unfinished work, but quota can still run out before a story is complete.

Design and plan: [story delivery design](docs/superpowers/specs/2026-10-06-story-delivery-design.md) · [implementation plan](docs/superpowers/plans/2026-10-06-story-delivery.md).

## Architecture

The code follows a layered (clean architecture) layout under `src/`:

- `app/`: Next.js routes and API handlers.
- `bootstrap/`: process startup, including the worker entry point.
- `domain/`: constants, contracts, and pure utilities.
- `application/`: use cases, pipeline stages and handlers, planning, verification, and delivery.
- `infrastructure/`: adapters for Codex, persistence (SQLite), Git, worktrees, GitHub CLI, process execution, and context files.
- `presentation/`: HTTP routes and worker presentation.
- `components/`: dashboard UI.

See [docs/backend-architecture.md](docs/backend-architecture.md) for application services, the worker, adapters, and how the parent agent communicates with subagents.

The stage flow is in [pipeline/runtime.ts](src/application/pipeline/runtime.ts) and [pipeline/stages.ts](src/application/pipeline/stages.ts). Profile and skill selection is in [context/agents.ts](src/infrastructure/context/agents.ts) and [context/skills.ts](src/infrastructure/context/skills.ts).

## Repository layout

| Path       | Content                                                         |
| ---------- | --------------------------------------------------------------- |
| `agents/`  | Agent profiles and upstream sources                             |
| `skills/`  | Skills bundled with the harness, with sources in `sources.json` |
| `rules/`   | Backend coding conventions                                      |
| `config/`  | Docker SSH and Codex sandbox configuration (seccomp)            |
| `scripts/` | Dev runner, OAuth proxy, e2e seed, and smoke scripts            |
| `tests/`   | Unit, integration, support, and Playwright e2e tests            |
| `docs/`    | Specs, implementation plans, verification reports               |

## Configuration

| Variable                   | Purpose                                                                        |
| -------------------------- | ------------------------------------------------------------------------------ |
| `HARNESS_DATA_DIR`         | Directory for harness data. The Docker image sets it to `/data`.               |
| `HARNESS_HOST`             | Host the server binds to. The Docker image sets it to `0.0.0.0`.               |
| `HARNESS_PRODUCTION`       | Production mode. Set to `1` in the Docker image.                               |
| `HARNESS_OAUTH_PROXY`      | Enables the OAuth proxy used for Codex login. Set to `1` in the Docker image.  |
| `HARNESS_TEST_MODE`        | Test mode, used by the test suites.                                            |
| `HARNESS_REPOS_DIR`        | Host folder mounted at `/repos` in Docker. Default `~/Documents/Personal`.     |
| `CODEX_BIN`                | Path to the Codex CLI binary.                                                  |
| `CODEX_HOME`               | Codex configuration and login directory. The Docker image sets it to `/codex`. |
| `PLAYWRIGHT_BROWSERS_PATH` | Playwright browser cache location (used in Docker).                            |

## Developing

Commands:

```sh
npm test                  # All Vitest tests
npm run test:unit         # Unit tests only
npm run test:integration  # Integration tests only
npx playwright install chromium
npm run test:e2e          # Playwright end-to-end tests
npm run typecheck         # TypeScript check (tsc --noEmit)
npm run build             # Next.js production build
```

Code checks:

```sh
npm run lint          # ESLint, warnings fail the run
npm run lint:fix      # Fix ESLint issues where supported
npm run format        # Format with Prettier
npm run format:check  # Check formatting
```

The e2e tests simulate the agent and use real Git, a test runner, and a real browser. They do not confirm the full flow with real models or real GitHub. The GitHub workflows in `.github/workflows/` run Claude Code actions and review only. They do not run the test, lint, or build commands.

Verification reports and design documents:

- [Approved design](docs/superpowers/specs/2026-09-23-agent-harness-design.md): requirements and how the project works.
- [Agent profiles](agents/README.md) and [skills](skills/README.md): instructions used by agents and how to update them.
- [Parent agent and subagents](docs/verification/2026-10-05-parent-subagents.md): native subagent trials and remaining limits.
- [Prepare and UI verification](docs/verification/2026-10-05-prepare-ui-verify.md): base sync and UI screenshot checks.
- [MVP and Docker verification](docs/verification.md): results and what is not yet confirmed.
- [Backend architecture](docs/backend-architecture.md).
- [Backend coding conventions](rules/backend-coding-conventions.md).
