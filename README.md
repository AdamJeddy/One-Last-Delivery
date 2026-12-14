# One Last Delivery

A 3D browser incremental game about clearing a depot full of parcels in a level waterfront town with distant hills.

Run `npm ci` followed by `npm run dev` and open the URL printed by Vite. The campaign starts on foot with 10,000 parcels. The first 300 serve six town stops. The next seven districts take you from Garden Row to Air Cargo. Deliver the last parcel to Island Light yourself.

- Walk with **WASD**, hold **Shift** to sprint and look with the mouse. Press **E** within 7.5 metres of the depot pile, including at spawn. Follow the arrow and minimap to the marked mat and press **E** again. On touch screens, hold the arrows or Run and drag the view.
- Use **F** to add or deliver one parcel at a time, **E** to fill the remaining space and **R** to return a load at the depot. Face a nearby door and press **Space** to toss an eligible load.
- Press **Q** at the pile or warehouse to buy equipment, improve sorting and hire couriers. With the cargo bike or a larger vehicle, use **W/S** to drive and **A/D** to steer. Riding a bike, scooter, van or truck switches to a third-person chase camera. The arrow keys also drive. Move the mouse, drag or use the right stick to look around independently. Press **C** or click the right stick to centre the camera. The camera follows again automatically while moving. Parking returns to first person. The minimap zooms out while riding to show upcoming turns.
- From the waterfront, take either end of the outer loop to reach the northern neighbourhood. The windmill marks the west, the clock tower marks the centre and the water tower marks the east. Follow the quay past the windmill turn for the west village, with two loops back to town.
- Press **T** in the warehouse before pickup to sort the next load for a bonus. Press **P** to pause. Progress saves in this browser.

### Retro 3D

The courier campaign starts in Retro 3D. Press **P**, choose **Art style**, then resume to compare it with Original. Both use the same campaign save. The style preference stays in this browser. Rendering quality controls the 3D canvas separately from the HUD.

The [concept catalogue](docs/art/retro/index.html) shows the art targets. The playable pass uses a shared surface atlas, sky panorama and the existing town models with updated details. The catalogue includes proposed models beyond this pass.

### Fleet and warehouse

- Press **B** at pickup to plan a two-stop run. Hold **Shift** to brake while driving. Press **V** to park and get out. A parked van or truck opens its rear cargo doors automatically. Press **O** beside it to open or close them.
- Stand beside your vehicle and press **X** to move a stack or **Z** to transfer one parcel. At the depot, park beside the pile, pick up a handful with **E**, then stow it in the vehicle. Press **V** to get back in.
- Visit the Market Bakery or Post Office on foot with **I** near its delivery entrance. Walk to the counter and use **E** to hand off the load when that shop is your destination. Press **I** again to go back outside. The outdoor delivery mat also works.
- With a trolley or better and a level 2 sorter, arrive empty at the warehouse. Press **L** to operate the forklift, **E** to lift, **W** to reach the dock and **E** to load. Press **L** to cancel.
- Open **Q** for training and crew upgrades. Hired couriers work for up to one hour away. The last parcel always belongs to you. After the final handoff, keep your fleet for another round or retire it for a permanent pay bonus.
- Open **P** for graphics, enlarged prompts, audio and save slots. The chase camera has three distances. If a vehicle gets stuck, use **Recover to depot** to bring it and its load back. Export a backup before importing another campaign.

### Handling and rewards

- Press **G** or tap **Set down** to leave your load in the world. Follow the gold dot and recover it with **E** within three metres. Your save and the depot stock both account for the reserved load.
- Hold **F** to stack or hand over parcels one by one. Quick hands accelerates repeat transfers. Strength increases capacity from the backpack onwards. Reach expands the depot radius up to 12 metres.
- Within 5 metres of the destination, press **E** to deliver on foot or from a vehicle. Beyond 5 metres and up to 6 metres, aim at the mat and press **Space** to throw one eligible parcel. A misdirected single parcel lands nearby. When carrying a stack, turn towards the mat before throwing. Fragile, heavy, oversized and final parcels need a direct handoff.
- Make consecutive trips, hand over multiple parcels together and build reputation at each stop. The three bonuses each cap at 25%. Setting a load down or completing a late express trip resets the streak. Milestone payouts count personal deliveries only.
- The town cycles through morning, sunset and night in ten minutes of scene time. The minimap highlights the outbound route and the way back after a handoff.

See the [asset sheets and campaign map](docs/town-review.pdf) for the stops, vehicles and sorting bay.

Add `?chapter=parcels` for the overhead dispatch prototype, `?chapter=first-lift` to open **The First Lift** with its existing save, or `?chapter=waterfront` for the earlier eight-parcel demo.

- [Game concept](docs/game-concept.md) describes the core loop, the town, and what makes route building interesting.
- [Progression and pacing](docs/progression-and-pacing.md) maps the campaign, estimates stage lengths, and scopes the first playable slice.
- [Development handoff](docs/development-handoff.md) records the 3D stack, milestones, team workflow, and first implementation assignment.
- [Phase 2 plan](docs/phase-2-uphill-demo.md) scopes the next playable chapter, ending with the first lift delivery.

These are working design notes. Playtime estimates are targets for playtesting.
