# pi-goal

Persistent long-horizon `/goal` mode for [Pi](https://github.com/earendil-works/pi), modeled after [Codex CLI](https://github.com/openai/codex). Requires Pi 1.9.0 for the agent settlement hooks.

## Install

```sh
pi install git:github.com/TnZzZHlp/pi-goal
```

From a local checkout, use `pi install .` or load it for one run with `pi -e ./src/index.ts`.

## Usage

| Command | Action |
| --- | --- |
| `/goal` | Show the current objective, status, and usage. In the UI, also open the action menu. |
| `/goal <objective>` | Set a goal and start working on it. |
| `/goal --budget 50k <objective>` | Set a budgeted goal. Also accepts counts like `50000` or `1.5m`. |
| `/goal pause` | Stop automatic continuation. Escape also pauses an active goal when it interrupts the run. |
| `/goal resume` | Resume a paused, blocked, or usage-limited goal. |
| `/goal edit [new objective]` | Change the objective without resetting usage, budget, or status. Omit the text to open the UI editor. |
| `/goal clear` | Remove the goal. |

Goals and usage are stored on the current Pi session branch. `/tree` and `/fork` restore the snapshot for the selected history. Restoring an active goal does not start a run on its own.

An `active` goal continues after Pi would otherwise stop. A `paused` goal waits for you to resume it. A `blocked` goal (shown as **stalled**) requires the same impasse for three consecutive goal turns; resuming starts a new audit. Terminal rate or quota errors mark a goal `usage_limited`; resume when the provider allows it. Other provider errors stop the run without changing the goal's status.

A goal becomes `budget_limited` at or above its token budget, or `complete` when the model verifies the objective. Neither can be resumed; set a new goal instead. The budget counts reported input, output, and cache tokens. It is checked after usage is reported, so a request can overshoot it and Pi may make a final request to summarize progress. It is not a spending cap.

## Model tools

- `get_goal`: Read the goal and remaining token budget.
- `create_goal`: Set an objective and optional `token_budget` when explicitly requested. Cannot replace an unfinished goal.
- `update_goal`: Mark the goal `complete` after verification, `blocked` after the blocked audit, or `paused` at your explicit request. Returns final usage for budgeted completion.

## Development

```sh
npm install
npm run check
npm test
```
