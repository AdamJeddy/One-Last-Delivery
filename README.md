# One Last Delivery

A 3D browser incremental game about clearing a depot full of parcels in a hillside town.

Run `npm ci` followed by `npm run dev` and open the URL printed by Vite. The first-person shift starts on foot with 300 parcels at the depot. Walk with **WASD**, look with the mouse, and press **E** near the depot pile or the marked delivery door to pick up or drop off parcels. Use **F** for one parcel and **R** to return your load at the depot. On touch screens, hold the movement arrows and drag the view. Unlock the handcart and cargo bike by completing deliveries, then equip them at the depot with **Q**. Progress saves in the current browser.

Add `?chapter=parcels` for the overhead dispatch prototype, `?chapter=first-lift` to open **The First Lift** with its existing save, or `?chapter=waterfront` for the earlier eight-parcel demo.

- [Game concept](docs/game-concept.md) describes the core loop, the town, and what makes route building interesting.
- [Progression and pacing](docs/progression-and-pacing.md) maps the campaign, estimates stage lengths, and scopes the first playable slice.
- [Development handoff](docs/development-handoff.md) records the 3D stack, milestones, team workflow, and first implementation assignment.
- [Phase 2 plan](docs/phase-2-uphill-demo.md) scopes the next playable chapter, ending with the first lift delivery.

These are working design notes. Playtime estimates are targets for playtesting.
