/** Vehicle motion uses normalized speed. Camera angles never enter this integrator. */
export function drive(speed: number, steering: number, gear: number, throttle: number,
  turn: number, brake: boolean, dt: number) {
  const motor = gear >= 5;
  const target = brake ? 0 : throttle < 0 ? throttle * .42 : throttle;
  const reversing = target * speed < 0;
  const acceleration = brake ? 7 : reversing ? 5 : !target ? 2.6 :
    gear === 6 ? 1.2 : gear === 5 ? 1.65 : gear === 4 ? 3.2 : 2.8;
  const step = acceleration * dt;
  const velocity = speed + Math.max(-step, Math.min(step, (reversing ? 0 : target) - speed));
  const wheel = turn === 0 ? 0 : steering + (turn - steering) * (1 - Math.exp(-12 * dt));
  const rolling = Math.min(1, Math.abs(velocity) / .36);
  const rate = (motor ? 2.12 : 2.8) * (1 - .35 * Math.abs(velocity));
  return { velocity, steering: wheel, rotation: wheel * dt * rate * rolling * Math.sign(velocity) };
}

export function orbit(offset: number, pitch: number, dx: number, dy: number) {
  const angle = offset + dx;
  return {
    offset: Math.atan2(Math.sin(angle), Math.cos(angle)),
    pitch: Math.max(-.42, Math.min(.22, pitch + dy)),
  };
}
