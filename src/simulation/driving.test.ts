import { expect, it } from 'vitest';
import { drive, orbit } from './driving';

for (const gear of [3,4,5,6]) {
  it('steers only when rolling and reverses steering for gear ' + gear, () => {
    expect(drive(0,0,gear,0,1,false,.05).rotation).toBe(0);
    expect(drive(.4,0,gear,1,1,false,.05).rotation).toBeGreaterThan(0);
    expect(drive(-.4,0,gear,-1,1,false,.05).rotation).toBeLessThan(0);
    expect(drive(.1,1,gear,-1,1,false,.1).velocity).toBe(0);
    expect(drive(.5,1,gear,1,1,true,.1).velocity).toBe(0);
    expect(drive(-.42,0,gear,-1,0,false,.1).velocity).toBe(-.42);
    expect(drive(1,1,gear,1,0,false,.1).rotation).toBe(0);
  });
}
it('wraps free look and limits vertical travel without a dead zone on return', () => {
  const view = orbit(0,0,Math.PI*2+.4,2);
  expect(view.offset).toBeCloseTo(.4);
  expect(view.pitch).toBe(.22);
  expect(orbit(view.offset,view.pitch,0,-.1).pitch).toBeCloseTo(.12);
});
