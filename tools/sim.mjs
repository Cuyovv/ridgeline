// Headless physics check: an autopilot rides whole courses and reports
// jumps, bails and speeds.  usage: [BIKE=id] node tools/sim.mjs [seed ...]
import { Track } from '../client/src/track.js';
import { BikePhysics } from '../client/src/physics.js';
import { bikeById } from '../client/src/bikes.js';
const spec = bikeById(process.env.BIKE || 'ridge');
const seeds = process.argv.slice(2).map(Number);
for (const seed of seeds.length ? seeds : [1, 2, 3]) {
  const t0 = Date.now();
  const tr = new Track(seed);
  const tBuild = Date.now() - t0;
  const ph = new BikePhysics(tr, spec);
  const dt = 1 / 120;
  let time = 0, bails = [], jumps = [], maxSp = 0, sumSp = 0, n = 0, maxAir = 0;
  while (ph.pos.z < tr.length && time < 400) {
    const look = ph.pos.z + 10 + ph.speed * 0.6;
    const tx = tr.trailX(look);
    const want = Math.atan2(tx - ph.pos.x, look - ph.pos.z);
    let err = want - ph.yaw; err = Math.atan2(Math.sin(err), Math.cos(err));
    const inp = { throttle: ph.speed < 17, brake: ph.speed > 21, steer: Math.max(-1, Math.min(1, -err * 3)), pitch: 0, whip: 0, hop: false };
    ph.step(dt, inp);
    for (const e of ph.events) {
      if (e.type === 'land') { if (e.air > 0.35) jumps.push(`z${ph.pos.z.toFixed(0)} air${e.air.toFixed(2)} imp${e.impact.toFixed(2)} sk${e.sketch.toFixed(2)}`); maxAir = Math.max(maxAir, e.air); }
      if (e.type === 'bail') bails.push(`z${e.pos.z.toFixed(0)} ${e.reason} v${e.vel.length().toFixed(1)}`);
    }
    ph.events.length = 0;
    if (ph.bailed) { let z = Math.max(2, ph.pos.z - 4); for (const f of tr.features) if (z > f.z0 - 6 && z < f.z0 + f.len) z = Math.max(2, f.z0 - 14); ph.reset(z); }
    time += dt; maxSp = Math.max(maxSp, ph.speed); sumSp += ph.speed; n++;
  }
  console.log(`seed ${seed} "${tr.name}" len ${tr.length} build ${tBuild}ms | time ${time.toFixed(1)}s avg ${(sumSp/n*3.6).toFixed(0)}kmh max ${(maxSp*3.6).toFixed(0)}kmh | trees ${tr.trees.length} rocks ${tr.rocks.length} grass ${tr.grass.length} | feats ${tr.features.map(f=>f.type[0]).join('')}`);
  console.log('  jumps', jumps.length, 'maxAir', maxAir.toFixed(2), jumps.slice(0, 8).join(' | '));
  console.log('  bails', bails.length, bails.slice(0, 6).join(' | '));
}
