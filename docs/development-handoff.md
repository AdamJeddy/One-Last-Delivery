# One Last Delivery development handoff

## Project state

The private GitHub repo is AdamJeddy/One-Last-Delivery. Main contains design notes. Read [game concept](game-concept.md) and [campaign pacing](progression-and-pacing.md). The latest product decision is a fully 3D browser game. Use the 3D direction below when older notes describe the camera or presentation differently.

## Player experience

A steep seaside town becomes a delivery network. Start with a handcart and one parcel. Use stairs and paved streets to show why vehicle choice matters. Upgrade to a cargo bike, then choose where to land a cable lift. The lift shortens the climb but leaves parcels to be delivered from the landing. The campaign eventually earns a self-running network and closes with a delivery to the summit observatory.

The prototype is one hillside, six addresses, a handcart, a bike and two possible lift landings. Target 10–15 minutes. The planned campaign target is 90–120 minutes and remains subject to playtesting.

## Technical direction

- TypeScript, Vite and Three.js with WebGL 2. Use a rotatable overhead 3D camera, low-poly models, simple lighting and restrained effects. Start with primitive geometry, then introduce original glTF assets.
- Responsive HTML/CSS for the parcel queue, route comparison and upgrades. Pointer controls work on desktop and touch. Test phone readability and camera gestures early.
- Keep simulation independent of rendering. A directed route graph records stops and edges with travel time, vehicle restrictions and capacity where needed. The scene animates the selected legs from simulation state.
- Store a versioned local save. Persist parcel assignments, progress, money and equipment consistently. A completed parcel pays exactly once. For the prototype, elapsed time advances only while the game is active.
- Use static hosting for shareable builds. Deployment can follow after local review. The prototype needs no backend or player account.

## Delivery sequence

| Milestone | Work | Acceptance |
| --- | --- | --- |
| 1. Walking skeleton | Create the Vite project, simulation state, a tiny 3D town and a handcart delivery. | A player can launch locally, select a destination, watch the cart follow a valid route, and receive one payment. |
| 2. Bike and route tradeoff | Add six addresses, stairs and a paved loop. Add batching, the bike purchase and route previews. | The bike cannot use stairs. At least one address favors the bike route and another favors the cart route. Players can see why before dispatch. |
| 3. Lift and prototype ending | Add two designed landings, purchase and relocation, one automated lift leg and a manual last stretch. | Each landing benefits different addresses. Players can complete a delivery via either lift and see a clear ending. |
| 4. Playtest build | Add versioned saves, touch tuning, simple audio, original art pass and a shareable static build. | Refresh during a delivery and finish without duplicate payout. Verify the full loop on desktop and a phone. Watch first-time players reach the first delivery, upgrade and lift without coaching. |
| 5. Campaign follow-up | Build staffed depots, districts, sorting and the summit finale using prototype evidence. | Each stage changes the player's decisions. Retune the original campaign estimates with measured play times. |

Use the original prototype targets as hypotheses: first delivery within a minute, first meaningful upgrade within 3–5 minutes, and first lift delivery within 10–15 minutes. Observe where the player waits or hesitates before adding content.

## Ownership and review

Codex owns product decisions, architecture, instructions, integration, reviews and playtesting. DeepSeek implements scoped tasks in a project workspace. Use Standard mode, DeepSeek Flash with Max reasoning, and Agent Teams. Flash is the starting model for implementation cost. Codex can assign work that needs deeper architectural review separately.

Use one root Harness session per milestone under the One Last Delivery workspace. Give teammates separate responsibilities when they share a checkout. For the first milestone, split simulation and rendering only after naming their data interface. One teammate owns simulation files, another owns map and animation files, and the root integrates. Keep each change reviewable. DeepSeek reports changed files, commands run, results and open questions. Codex reviews the diff and plays the build before advancing.

The Harness command-line route reads credentials stored in Settings through an explicit profile patch for headless runs. The patch enables the credential service and sets the default model and Agent Teams on new sessions. Use a read-only session for diagnostics and a workspace-write session for implementation. Keep the API key in the Harness store. Resume a milestone using its session ID when needed. If Desktop owns a live session, let it release the session before resuming from a different runtime.

The **One Last Delivery** Harness workspace was created against the checkout. Its grouped team test, `session-74e6ad5b-5203-4032-a842-1b4478ea6bd2`, completed through local RPC. The saved conversation records Agent Teams and Max effort. Start implementation in a fresh session created with this workspace selected.

For a new local Web host, start `dsh web --patch <team-patch.yml> --no-open --host 127.0.0.1 --port 0`. Put the patch before Web flags. The patch sets `agent-default-model.config` to `{ provider: deepseek-official, model: deepseek-flash, reasoningEffort: max }` and `agent-team.config` to `{ defaultEnabled: true }`. For headless runs, also set the `credentials` row to `disabled: false` so the CLI can use the saved key. This applies to the launched host and new sessions, so other projects keep their current defaults.

## First assignment for DeepSeek

> Implement milestone 1 on a feature branch. Start from the private One Last Delivery repo and read the design documents. Use TypeScript, Vite and Three.js. Build a small 3D waterfront map with a depot and two clickable addresses, one cart, one parcel, valid authored route edges and a simple parcel/cash HUD. Selecting a destination must preview the path. Dispatch animates the cart along that path and completes the delivery once. Separate simulation state from the renderer and use primitive geometry to keep the first review focused on interaction. Run the production build and demonstrate the delivery in the local browser. Report the branch, changed files, checks and how to reproduce the result.

Review one completed delivery before assigning the bike, full six-address map, lift, or campaign systems.
