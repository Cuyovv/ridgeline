// The garage. Every bike is modelled in Blender (blender/bike.py and
// blender/bikes.py) and tuned here. Physics numbers are relative to the
// RF-250, which the rest of the game was balanced on.
export const BIKES = [
  {
    id: 'ridge',
    name: 'RF-250',
    kind: 'Four-stroke MX',
    blurb: 'The all-rounder. Smooth power, planted on landings.',
    file: 'bike',
    sound: '4t',
    power: 11.5, top: 26, curve: 2, brake: 15, flip: 10, spin: 12, hop: 1, grip: 1,
    wheelbase: 1.48, wheels: [0.352, 0.336],
  },
  {
    id: 'kestrel',
    name: 'K-125',
    kind: 'Two-stroke MX',
    blurb: 'Light and screaming. Keep it pinned, it flips like nothing else with a pipe.',
    file: 'bike_kestrel',
    sound: '2t',
    power: 10.6, top: 27, curve: 3.2, brake: 15, flip: 11.6, spin: 13.4, hop: 1.07, grip: 0.97,
    wheelbase: 1.45, wheels: [0.352, 0.336],
  },
  {
    id: 'talus',
    name: 'T-450X',
    kind: 'Four-stroke enduro',
    blurb: 'Big bore, big tank. Fastest flat out, slow to throw around.',
    file: 'bike_talus',
    sound: '4t-big',
    power: 12.8, top: 27.8, curve: 2, brake: 16, flip: 8.8, spin: 10.6, hop: 0.94, grip: 1.06,
    wheelbase: 1.5, wheels: [0.352, 0.336],
  },
  {
    id: 'volt',
    name: 'VX-E',
    kind: 'Electric MX',
    blurb: 'Full-size electric. Instant torque out of every turn, tops out early.',
    file: 'bike_volt',
    sound: 'ev',
    power: 14, top: 24.5, curve: 4, brake: 15.5, flip: 9.6, spin: 11.6, hop: 1, grip: 1.03,
    wheelbase: 1.48, wheels: [0.352, 0.336],
  },
  {
    id: 'ember',
    name: 'EM-1',
    kind: 'Electric trail',
    blurb: 'Featherweight e-bike on 19s. Slow on the straights, a toy in the air.',
    file: 'bike_ember',
    sound: 'ev-light',
    power: 12.4, top: 21.5, curve: 4, brake: 14, flip: 12.8, spin: 14.6, hop: 1.13, grip: 0.94,
    wheelbase: 1.26, wheels: [0.33, 0.33],
  },
];

export const bikeById = (id) => BIKES.find((b) => b.id === id) || BIKES[0];

// 1..5 bars for the picker, scaled across the garage
export function bikeBars(b) {
  const span = (k) => {
    const v = BIKES.map((x) => x[k]);
    return [Math.min(...v), Math.max(...v)];
  };
  const bar = (k, val = b[k]) => {
    const [lo, hi] = span(k);
    return 1 + Math.round(((val - lo) / (hi - lo || 1)) * 4);
  };
  return [
    ['Power', bar('power')],
    ['Top speed', bar('top')],
    ['Air', bar('flip')],
    ['Grip', bar('grip')],
  ];
}
