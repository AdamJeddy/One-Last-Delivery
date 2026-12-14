import { expect, it } from 'vitest';
import { deliveryDoor } from '../scene/chapter-markers';
import { createCourierShift } from './courier-shift';

const van = { version: 2, delivered: 3, gear: 5, cash: 500, x: 16, z: 7 };

it('preserves a split manifest across unloading, delivery, a reload and remounting', () => {
  const game = createCourierShift(deliveryDoor, { ...van, x: 10 });
  game.plan();
  expect(game.snapshot()).toMatchObject({ carrying: 21, split: 10, stop: {id:'bakery'} });
  game.park(0);
  game.transfer();
  expect(game.snapshot()).toMatchObject({ carrying: 4, parked: {count:17}, stock:9976 });
  const walk = createCourierShift(deliveryDoor, { ...game.serialize(), ...deliveryDoor('bakery') });
  walk.interact();
  expect(walk.snapshot()).toMatchObject({ delivered:7, split:6, stock:9976 });
  const resume = createCourierShift(deliveryDoor, { ...walk.serialize(), x:12.4,z:7 });
  resume.park(0);
  expect(resume.snapshot()).toMatchObject({ parked:null, carrying:17, activeGear:5 });
  const route = createCourierShift(deliveryDoor, { ...resume.serialize(), ...deliveryDoor('bakery') });
  route.interact();
  expect(route.snapshot()).toMatchObject({ carrying:11, split:0, stop:{id:'fish-market'} });
});

it('reserves parked cargo from staff and rejects remote mounting', () => {
  const game = createCourierShift(deliveryDoor, { ...van, employees: 5, x: 10 });
  game.interact();
  game.park(0);
  const remote = createCourierShift(deliveryDoor, { ...game.serialize(), x: 22, z: 7 });
  remote.tick(60000);
  remote.park(0);
  expect(remote.snapshot()).toMatchObject({parked:{ count:21 }, carrying:0, delivered:3});
});

it('charges for training once per rank and carries bonuses through a reload', () => {
  const game = createCourierShift(deliveryDoor, { ...van, x:10 });
  expect(game.train(2)).toBe(true);
  expect(game.train(9)).toBe(false);
  expect(createCourierShift(deliveryDoor, game.serialize()).snapshot()).toMatchObject({cash:450,pickupRadius:8});
});

it('limits offline runs and protects the sealed island delivery', () => {
  const game = createCourierShift(deliveryDoor, { ...van, employees: 1, delivered: 5100, savedAt: 1000 });
  expect(game.offline(7201000)).toBe(200);
  expect(game.snapshot()).toMatchObject({ auto:200, wages:200, cash:1500 });
  expect(game.offline(7201000)).toBe(0);
  const final = createCourierShift(deliveryDoor, { ...van, employees: 5, delivered: 9997, savedAt: 1000 });
  expect(final.offline(60000)).toBe(2);
  expect(final.snapshot().stock).toBe(1);
});

it('offers separate keep-fleet and prestige choices only after completion', () => {
  expect(createCourierShift(deliveryDoor, van).nextCampaign(true)).toBeNull();
  const game = createCourierShift(deliveryDoor, { ...van, delivered: 10000 });
  const rest = createCourierShift(deliveryDoor, game.nextCampaign(false));
  expect(rest.snapshot()).toMatchObject({gearIndex:0, prestige:1, stock:10000, laps:1});
  expect(game.nextCampaign(true)).toMatchObject({gear:5, cash:500, prestige:0});
});

it('finishes pre-expansion freight before joining the new rounds', () => {
  const save = { ...van, rep:Array(12).fill(5), delivered:6497, carrying:10, x:55,z:-27 };
  const game = createCourierShift(deliveryDoor, save);
  expect(game.snapshot()).toMatchObject({ carrying:10, stop:{id:'airport'}, reputation:5 });
  game.interact();
  expect(game.snapshot()).toMatchObject({ delivered:6507, stop:{id:'arcade'}, reputation:0 });
});

it('loads and scans once at the automated bay and awards the daily run once', () => {
  const game = createCourierShift(deliveryDoor, { ...van, level:3, x:14, z:-5, autoLoad:true });
  game.tick(16); game.tick(16);
  expect(game.snapshot()).toMatchObject({carrying:21, sorted:true, sortedLoads:1});
  const atDoor = createCourierShift(deliveryDoor, { ...game.serialize(), ...deliveryDoor('fish-market') });
  atDoor.interact();
  expect(atDoor.snapshot().daily).toBe(12);
  const credits = atDoor.snapshot().cash;
  const replay = createCourierShift(deliveryDoor, { ...game.serialize(), daily:12, ...deliveryDoor('fish-market') });
  replay.interact();
  expect(replay.snapshot().cash).toBe(credits - 60);
});

it('requires lifting and reaching the dispatch hood before loading a sorted vehicle', () => {
  const game = createCourierShift(deliveryDoor, { ...van, level:2, x:14,z:-6 });
  game.toggleForklift();
  game.move(0,-1,.1);
  expect(game.snapshot().forklift?.progress).toBe(0);
  game.liftPallet();
  game.liftPallet();
  expect(game.snapshot().carrying).toBe(0);
  for(let i=0;i<22;i++) game.move(0,-1,.1);
  game.liftPallet();
  expect(game.snapshot()).toMatchObject({carrying:21,stock:9976,sorted:true,forklift:null});
});

it('keeps the courier and dropped parcels outside a parked van', () => {
  const game = createCourierShift(deliveryDoor, { ...van, carrying: 3 });
  game.park(0);
  game.transfer();
  for (let step=0; step<12; step++) game.move(-1,0,.1);
  expect(game.snapshot().x).toBeGreaterThan(van.x+1);
  game.drop(-Math.PI/2);
  expect(game.snapshot().loose!.x).toBeGreaterThan(van.x+1);
});

it('can hand-load a parked van without creating extra stock or bypassing its doors', () => {
  const game = createCourierShift(deliveryDoor, {...van, x:8, z:7});
  game.park(0,true);
  expect(game.snapshot()).toMatchObject({parked:{doors:true}, manualPickup:true});
  game.interact();
  game.transfer(true);
  expect(game.snapshot()).toMatchObject({carrying:3,parked:{count:1},stock:9993});
  game.toggleDoors();
  game.transfer();
  expect(game.snapshot().carrying).toBe(3);
  const restored = createCourierShift(deliveryDoor, game.serialize());
  expect(restored.snapshot().parked?.doors).toBe(false);
  restored.toggleDoors();
  restored.transfer();
  restored.park(0);
  expect(restored.snapshot()).toMatchObject({carrying:4,stock:9993,parked:null});
});

it('stops the nose before the seawall, reverses out and returns a stuck load intact', () => {
  const game = createCourierShift(deliveryDoor, {...van, carrying:6});
  for(let i=0;i<6;i++) game.move(0,1,.1,false,Math.PI);
  expect(game.snapshot().blocked).toBe(true);
  expect(game.snapshot().z).toBeLessThan(9.4);
  game.move(0,-1,.1,false,Math.PI);
  expect(game.snapshot().blocked).toBe(false);
  expect(game.resetRide()).toBe(true);
  expect(game.snapshot()).toMatchObject({carrying:6,x:9.5,z:7.5,stock:9991});
});

it('lets the driver top up a trolley one parcel at a time while parked', () => {
  const game = createCourierShift(deliveryDoor,{...van,gear:2,x:7});
  game.park(0);
  for(let i=0;i<12;i++) { game.interact(true); game.transfer(true); }
  expect(game.snapshot()).toMatchObject({carrying:0,parked:{count:10},stock:9987});
});
