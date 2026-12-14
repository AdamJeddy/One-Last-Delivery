# One Last Delivery

A 3D browser incremental game about clearing a depot full of parcels in a hillside town.

Run `npm ci` followed by `npm run dev` and open the URL printed by Vite. The first-person campaign starts on foot with 10,000 parcels. The first 300 serve six town stops. The next five districts take you from Garden Row to Air Cargo. Deliver the last parcel to Island Light yourself.

- Walk with **WASD**, hold **Shift** to sprint and look with the mouse. Press **E** within 7.5 metres of the depot pile, including at spawn. Follow the arrow and minimap to the marked mat and press **E** again. On touch screens, hold the arrows or Run and drag the view.
- Use **F** to add or deliver one parcel at a time, **E** to fill the remaining space and **R** to return a load at the depot. Face a nearby door and press **Space** to toss an eligible load.
- Press **Q** at the pile or warehouse to buy equipment, improve sorting and hire couriers. With the cargo bike or a larger vehicle, use **W/S** to drive and **A/D** to steer.
- Press **T** in the warehouse before pickup to sort the next load for a bonus. Press **P** to pause. Progress saves in this browser.

See the [asset sheets and campaign map](docs/town-review.pdf) for the stops, vehicles and sorting bay.

Add `?chapter=parcels` for the overhead dispatch prototype, `?chapter=first-lift` to open **The First Lift** with its existing save, or `?chapter=waterfront` for the earlier eight-parcel demo.

- [Game concept](docs/game-concept.md) describes the core loop, the town, and what makes route building interesting.
- [Progression and pacing](docs/progression-and-pacing.md) maps the campaign, estimates stage lengths, and scopes the first playable slice.
- [Development handoff](docs/development-handoff.md) records the 3D stack, milestones, team workflow, and first implementation assignment.
- [Phase 2 plan](docs/phase-2-uphill-demo.md) scopes the next playable chapter, ending with the first lift delivery.

These are working design notes. Playtime estimates are targets for playtesting.
