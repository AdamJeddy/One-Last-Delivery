# Phase 2 — The First Lift

## Goal

Turn the waterfront demo into a 10–15 minute first chapter. The player does a few deliveries themselves, discovers why different routes favor different vehicles, and places a cable lift that solves part of the climb. End when a parcel reaches its door after traveling on the lift. The question for playtesting is whether players can explain why they picked a landing and which route they want to improve next.

The current local prototype already has two destinations, eight repeatable deliveries, a faster cargo bike, an in-game HUD, and interactive first-delivery coaching. Use it as the starting point. Replace the eight-parcel quota with named orders that introduce one new decision at a time. Keep the short tutorial and the reusable Help screen.

## Town and delivery flow

| Address | Place | Why it is here |
| --- | --- | --- |
| Fish Market | Waterfront | A straightforward first handcart trip with a clear view of the whole route. |
| Chandlery | Waterfront | Shares the quay with Fish Market, creating an easy two-stop batch. |
| Bakery | Market Square | Sits above a staircase. A handcart can use the stairs. A bike needs the paved road. |
| General Store | Market Square | Shares the lower lift landing and a short delivery path with the Bakery. |
| Post Office | Upper terrace | Gives the higher lift landing a clear advantage on ridge orders. |
| Lighthouse Point | Upper terrace | Keep the existing landmark and use it as an alternate final destination for the higher landing. |

Harbour Depot is the origin. The paved road climbs through both districts, while stairs make a direct pedestrian path to Market Square. The lift starts near the depot. The player can connect it to **Market Square**, which serves the most nearby addresses, or **Upper Terrace**, which cuts the most climbing for the Post Office and Lighthouse. Put the landings where their benefits are legible in the 3D scene.

Give the player two scripted orders with distinct delivery requirements as soon as there is a genuine choice. Keep destinations attached to parcels. The player chooses which orders to take, in what order, and which available route to use. Parcels are no longer interchangeable.

## Chapter pacing

These are first-run targets. Tune fees, order volume and animation speeds after watching real players.

| Elapsed target | Player experience | Milestone that advances the chapter |
| --- | --- | --- |
| 0–1 min | The tutorial points to the Fish Market order, highlights the route and prompts the player to dispatch. | One successful delivery and payout. |
| 1–3 min | The quay opens. Bundle Fish Market and Chandlery orders into one outing and see the stops before sending the cart. | Complete a two-stop outing. |
| 3–5 min | Buy the cargo bike. Compare the faster paved route with the handcart stairs to the Bakery. | Serve Market Square using either vehicle. |
| 5–8 min | Fulfill a small set of market and terrace orders. See how much time the uphill trips take and compare the two lift landings. | Earn the lift kit and choose a landing. |
| 8–12 min | Send a parcel through the lift, see it arrive at the landing, and carry it the final stretch. | A parcel reaches its door via the lift. |
| 12–15 min | Allow room for exploration or a changed landing. Show the completed route and give the player a replay option. | Chapter complete. |

Keep 50 credits as the bike's first tuning point. Treat the lift cost, arrival times, and all payout changes as balance data. Confirm with a sheet or script that the required orders can finance the bike and lift kit on any supported path. The lift must remain attainable after buying the bike, and the player must always have a paying order they can serve with their current equipment. Show distance, estimated time and payout before dispatch. Let players compare both landings on the same available orders, and move a placed lift once for free before the first lift delivery.

Start with two dispatch slots. A batch can serve up to two distinct stops, which the player can reorder and preview. Start with one parcel type and one active vehicle run at a time. Moving parcels on the lift uses an explicit transfer with a clear second dispatch from the landing. Award payment at the final address. Reuse the current animation and HUD conventions. Replace repeated collect clicks with return to depot at the end of the run, with a visible short return and an obvious next available order.

## Implementation plan

| Work package | Build | Done when |
| --- | --- | --- |
| 0. Preserve the current demo | Review the local feature branch, rerun the baseline checks and capture a working Git checkpoint before building further. Keep the existing playable build as a fallback. | The current demo and tests reproduce from the checkpoint. |
| 1. Orders and map | Define order identity, named districts, shared world anchors, route edges and scene placement. Add six destination markers and a short authored order sequence. | Every destination is visible or easy to find. Order identity carries from selection through arrival. Rendering and simulation use the same anchor data. |
| 2. Vehicles and batches | Add ordered stops, route previews and edge restrictions. Give cart and bike genuinely different available routes. Show payout and estimated time for the whole batch. | A batch delivers at both correct doors. One supported route favors the bike and one favors the cart. Repeated clicks cannot pay twice. |
| 3. Build a lift | Compare both landings from the map, place a lift, animate its parcel movement and let the player complete the last leg. Add the chapter ending. | Both landings can finish the chapter. Each wins on different orders. The final delivery never pays out at the transfer point. |
| 4. Save and teach | Add a versioned browser save, adapt contextual coaching, and keep Help available. Introduce batching and the lift when they become actionable. | Reload mid-trip and mid-transfer, finish once, and receive one payout per order. A new player can proceed without help from the facilitator. |
| 5. Playtest and release candidate | Check desktop and touch layouts, run the full chapter on both lift choices, and conduct a small first-play test. Prepare a local build for review before sharing externally. | Both routes to the ending work on desktop and phone. Players can see the next action and describe a meaningful landing tradeoff. |

## Technical rules and verification

- Keep TypeScript, Three.js, Vite and the HTML/CSS HUD. The simulation owns order state, money and progress. The scene displays movement and sends player actions, including from 3D markers.
- Define the boundary before parallel work. Orders have stable IDs and fixed destinations. Edges reference shared node IDs and carry vehicle restrictions, distance and travel time. An itinerary lists ordered legs and the action needed at each transfer.
- Keep the save small. Store a schema version, chapter progress, equipment, credits, authored order IDs and states, lift placement, and the current leg's progress. Persist arrival and payout together. Treat the current demo's saved tutorial preference independently from the new chapter's progress. Validate data on load and give the player a clear option to begin a fresh shift if recovery fails.
- Add focused tests for stairs restrictions, valid itineraries, multi-stop payouts, unlock affordability, landing differences and reload during delivery or transfer. Verify with a production build and browser runs. Test touch and keyboard input, Help and tutorial skip/replay, and whether the destination labels are readable on a small phone.
- Ask 3–5 first-time players to play without coaching. Record time to first delivery, bike and lift, where they stop or ask a question, and why they chose a landing. Use 10–15 minutes as the target range. If players finish but cannot explain the landing choice, change how the route works or how clearly the map presents it before expanding the campaign.
- Keep this phase single-player with local saving. Defer staffed depots, hands-off district delivery, co-op, the full campaign, and publishing.

## Agent handoff

Codex owns the design, the contract, playtesting, and integration review. Use the existing **One Last Delivery** Harness group with **Standard mode, DeepSeek Flash, Max reasoning, and Agent Teams**. Give one lead an explicit milestone and use teammates only where file ownership can be separated. Treat the Team task board and the Git diff as the handoff record. Verify actual output and checks before advancing even if a Harness run stops without a final message.

First package after the checkpoint: define the order and route interfaces together, then delegate the delivery model and focused tests to one teammate, and the six-address map, paths and markers to another. The lead connects one named Fish Market order to the existing tutorial. Review a playable delivery through that new boundary before building batches or lift placement.
