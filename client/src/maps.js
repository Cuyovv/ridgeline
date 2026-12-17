// Mountains to ride. Every track is generated from a seed; the seed also
// picks the map (seed % the number of generated maps; the bike park is one fixed seed), so rooms, leaderboards and invite
// links keep working with a single number.
//
// track:  how the line is cut (grade, width, how twisty, which features)
// props:  what grows on the hill
// look:   ground, sky, light, fog and far mountains
export const MAPS = [
  {
    id: 'pinewood',
    name: 'Pinewood',
    blurb: 'Alpine forest. Flowing berms, tables and kickers under the pines.',
    track: {
      grade: [0.15, 0.2],
      length: [1650, 2100],
      width: 3.1,
      twist: 1,
      feats: { table: 3, double: 2.2, rollers: 2, drop: 1.4, kicker: 2.4 },
      gap: [40, 115],
    },
    props: {
      forest: 1,
      trees: [['Birch', 0.12], ['PineDead', 0.05], ['PineA', 0.35], ['PineB', 0.24], ['PineC', 0.24]],
      grass: 1,
      bush: 'Fern',
      bushRate: 0.12,
      rocks: 1,
      logs: true,
      tall: null,
    },
    look: {
      grassA: '#5F6D36', grassB: '#7C7A44', grassDry: '#9A8B57', forest: '#4A4330',
      dirt: '#8B6A48', dirtDark: '#664B33', dirtLight: '#A5845E',
      rock: '#7E7A71', rockDark: '#5E5B55', snow: '#E9ECEE', snowLine: [85, 120],
      haze: '#C9CFC9', zenith: '#4C78A8', mid: '#8FB0C8', skyGround: '#8E9286',
      sun: '#FFF0DA', sunI: 3.1, sunDir: [-0.45, 0.62, 0.64],
      hemiSky: '#B8CCE0', hemiGround: '#5E5540', hemiI: 1.15, fogNear: 120,
      far: '#4F6278', farSnow: '#E4E9EE', dust: [0.62, 0.5, 0.38], spray: [0.42, 0.42, 0.3], farSnowLine: 380,
      tint: {},
    },
    names: {
      adj: ['Ochre', 'Larch', 'Granite', 'Cinder', 'Juniper', 'Hollow', 'Lantern', 'Rook', 'Bramble', 'Saddle', 'Cobalt', 'Tamarack', 'Slate', 'Moraine', 'Fescue'],
      noun: ['Gully', 'Chute', 'Spur', 'Ridge', 'Draw', 'Couloir', 'Traverse', 'Bench', 'Run', 'Fall Line', 'Notch', 'Shoulder'],
    },
  },
  {
    id: 'redrock',
    name: 'Redrock',
    blurb: 'Desert canyon. Fast and wide open, big tables and drops between sandstone spires.',
    track: {
      grade: [0.12, 0.16],
      length: [1900, 2400],
      width: 3.7,
      twist: 0.8,
      feats: { table: 3.4, double: 2.8, rollers: 1, drop: 2.6, kicker: 0.8 },
      gap: [38, 100],
    },
    props: {
      forest: 0.22,
      trees: [['Juniper', 0.8], ['PineDead', 0.2]],
      grass: 0.35,
      bush: 'Sage',
      bushRate: 0.3,
      rocks: 2.2,
      logs: false,
      tall: ['Hoodoo', 'HoodooB'],
      tallRate: 0.008,
    },
    look: {
      grassA: '#A87A4E', grassB: '#B98C5C', grassDry: '#C9A676', forest: '#8C5E3E',
      dirt: '#B0683E', dirtDark: '#8A4C2C', dirtLight: '#CF8D5C',
      rock: '#B25E38', rockDark: '#8A4429', snow: '#E9D9C2', snowLine: [9999, 9999],
      strata: ['#A9502C', '#C9743F', '#E0A36B', '#B8603A'],
      haze: '#E2CDB2', zenith: '#3F79B8', mid: '#9DBFD8', skyGround: '#B79A7C',
      sun: '#FFE6C4', sunI: 3.4, sunDir: [-0.3, 0.78, 0.55],
      hemiSky: '#C9D8E6', hemiGround: '#8A5A3A', hemiI: 1.2, fogNear: 180,
      far: '#9A6A52', farSnow: '#D9B48E', dust: [0.72, 0.46, 0.32], spray: [0.66, 0.52, 0.38], farSnowLine: 420,
      tint: { Rock: '#E3A27A', GrassBlade: '#E6C69A', Needles: '#C9C0A0' },
    },
    names: {
      adj: ['Rust', 'Mesa', 'Cinder', 'Coyote', 'Sorrel', 'Painted', 'Dry', 'Copper', 'Sunset', 'Ash', 'Burnt', 'Saltbush'],
      noun: ['Wash', 'Arroyo', 'Rim', 'Slickrock', 'Bench', 'Canyon', 'Fin', 'Butte', 'Draw', 'Gulch', 'Ledges'],
    },
  },
  {
    id: 'frostline',
    name: 'Frostline',
    blurb: 'Snowy high country. Steep, fast and narrow, with rollers and big drops.',
    track: {
      grade: [0.19, 0.24],
      length: [1500, 1900],
      width: 3.0,
      twist: 1.1,
      feats: { table: 2, double: 1.2, rollers: 3, drop: 2.2, kicker: 1.6 },
      gap: [45, 120],
    },
    props: {
      forest: 0.75,
      trees: [['PineSnowA', 0.38], ['PineSnowB', 0.3], ['PineSnowC', 0.26], ['PineDead', 0.06]],
      grass: 0.25,
      bush: null,
      rocks: 1.1,
      logs: true,
      tall: null,
    },
    look: {
      grassA: '#E6EAEE', grassB: '#D6DEE6', grassDry: '#C9CFC9', forest: '#BFC8D0',
      dirt: '#6E5A4A', dirtDark: '#4E4036', dirtLight: '#9C8C80', edge: '#C2C6C6',
      rock: '#6C6F74', rockDark: '#4C4F55', snow: '#F2F5F8', snowLine: [40, 80],
      haze: '#D3DCE4', zenith: '#5D7FA6', mid: '#A9BDD0', skyGround: '#C4CCD4',
      sun: '#F4F4FF', sunI: 2.7, sunDir: [-0.55, 0.42, 0.7],
      hemiSky: '#C8D6E6', hemiGround: '#9AA2AA', hemiI: 1.35, fogNear: 90,
      far: '#7A8CA2', farSnow: '#F1F4F7', dust: [0.5, 0.45, 0.42], spray: [0.62, 0.64, 0.67], farSnowLine: 160,
      tint: { Rock: '#C8CED6', GrassBlade: '#DCD6BE' },
    },
    names: {
      adj: ['Hoarfrost', 'Glacier', 'Cornice', 'Whiteout', 'Rime', 'Powder', 'Icefall', 'Boreal', 'Northface', 'Frozen', 'Sleet'],
      noun: ['Couloir', 'Bowl', 'Chute', 'Ridge', 'Col', 'Traverse', 'Gully', 'Headwall', 'Cirque', 'Line'],
    },
  },
  {
    id: 'ambergrove',
    name: 'Ambergrove',
    blurb: 'Autumn woods. Tight and twisty through the birches, with kickers and doubles.',
    track: {
      grade: [0.13, 0.17],
      length: [1600, 2000],
      width: 3.1,
      twist: 1.2,
      feats: { table: 1.6, double: 2.6, rollers: 2.2, drop: 0.8, kicker: 3.4 },
      gap: [36, 95],
    },
    props: {
      forest: 1.2,
      trees: [['BirchGold', 0.36], ['BirchRed', 0.24], ['Birch', 0.1], ['PineA', 0.18], ['PineB', 0.12]],
      grass: 1,
      bush: 'Fern',
      bushRate: 0.18,
      rocks: 0.8,
      logs: true,
      tall: null,
    },
    look: {
      grassA: '#7D6E32', grassB: '#9A7C3A', grassDry: '#B48E46', forest: '#7A4A26',
      dirt: '#6E4E36', dirtDark: '#4E3624', dirtLight: '#8E6C4C',
      rock: '#7A746A', rockDark: '#5A554D', snow: '#E9ECEE', snowLine: [140, 190],
      haze: '#D9C7A8', zenith: '#5A7EA8', mid: '#B5B9B2', skyGround: '#9A8466',
      sun: '#FFD9A6', sunI: 3.0, sunDir: [-0.6, 0.45, 0.66],
      hemiSky: '#D0C8B8', hemiGround: '#6A4A2A', hemiI: 1.15, fogNear: 100,
      far: '#6E6A6E', farSnow: '#E4E0D8', dust: [0.52, 0.4, 0.3], spray: [0.55, 0.42, 0.22], farSnowLine: 470,
      tint: { GrassBlade: '#F2C46E' },
    },
    names: {
      adj: ['Amber', 'Russet', 'Bracken', 'Maple', 'Hazel', 'Copper', 'Harvest', 'Foxglove', 'Rowan', 'Tawny', 'Ember'],
      noun: ['Hollow', 'Wood', 'Dell', 'Glade', 'Brook', 'Run', 'Gill', 'Coppice', 'Lane', 'Combe', 'Thicket'],
    },
  },
  {
    // hand-built: one fixed layout (see track.js for the shapes)
    id: 'bikepark',
    name: 'Bike Park',
    blurb: 'Hand-built freeride park. Jump lines, wall rides, a big drop and a foam pit.',
    fixed: true,
    track: {
      grade: [0.125, 0.125],
      length: [1290, 1290],
      width: 3.6,
      twist: 0,
      feats: {},
      gap: [0, 0],
    },
    layout: {
      checkpoints: [345, 700, 1010],
      // lateral S-bends: z0..z1 shifts the line by dx; wall: banked into a wall ride
      bends: [
        { z0: 245, z1: 335, dx: 22 },
        { z0: 522, z1: 612, dx: -30, wall: true },
        { z0: 788, z1: 868, dx: 20 },
        { z0: 1092, z1: 1162, dx: -14 },
      ],
      // k scales a feature's length (bigger jumps for the same shape)
      features: [
        { type: 'table', z0: 70, h: 1.8, k: 1, name: 'Jump line' },
        { type: 'table', z0: 118, h: 2.1, k: 1.15 },
        { type: 'table', z0: 170, h: 2.5, k: 1.3 },
        { type: 'double', z0: 375, h: 1.7, k: 1 },
        { type: 'double', z0: 428, h: 2.0, k: 1.15 },
        { type: 'kicker', z0: 488 },
        { type: 'drop', z0: 618, h: 2.2, k: 0.9, name: 'Step-down' },
        { type: 'drop', z0: 728, h: 4.2, k: 1.3, name: 'The big drop' },
        { type: 'rollers', z0: 880 },
        { type: 'table', z0: 925, h: 3.4, k: 1.6, name: 'Big table' },
        { type: 'double', z0: 1040, h: 2.2, k: 1.3 },
        { type: 'kicker', z0: 1186 },
        { type: 'foam', z0: 1196, len: 34, depth: 1.6, name: 'Foam pit' },
      ],
    },
    props: {
      forest: 0.55,
      trees: [['PineA', 0.4], ['PineB', 0.3], ['Birch', 0.22], ['PineC', 0.08]],
      grass: 1.1,
      bush: 'Fern',
      bushRate: 0.08,
      rocks: 0.5,
      logs: false,
      tall: null,
    },
    look: {
      grassA: '#5C7A34', grassB: '#7E9244', grassDry: '#A09A5A', forest: '#46512E',
      dirt: '#7A5A3C', dirtDark: '#57402B', dirtLight: '#9A7650',
      rock: '#7E7A71', rockDark: '#5E5B55', snow: '#E9ECEE', snowLine: [9999, 9999],
      haze: '#CBD6D2', zenith: '#3D74B0', mid: '#8EB8D6', skyGround: '#8C977E',
      sun: '#FFF3DE', sunI: 3.2, sunDir: [0.5, 0.66, 0.56],
      hemiSky: '#B8D0E6', hemiGround: '#5A6040', hemiI: 1.2, fogNear: 150,
      far: '#55708A', farSnow: '#E4E9EE', dust: [0.56, 0.44, 0.32], spray: [0.4, 0.44, 0.28], farSnowLine: 420,
      tint: { GrassBlade: '#D8E2A0' },
    },
    names: { adj: ['Main'], noun: ['Line'] },
  },
];

// generated maps take turns by seed; the bike park is one fixed seed
export const PARK_SEED = 0xb1ce0001;
const GEN = MAPS.filter((m) => !m.fixed);
export const mapOf = (seed) => ((seed >>> 0) === PARK_SEED ? mapById('bikepark') : GEN[(seed >>> 0) % GEN.length]);
export const mapById = (id) => MAPS.find((m) => m.id === id) || MAPS[0];

// a fresh seed on the given map
export function seedFor(mapId) {
  if (mapId === 'bikepark') return PARK_SEED;
  const i = Math.max(0, GEN.findIndex((m) => m.id === mapId));
  const base = Math.floor(Math.random() * Math.floor(0xffffffff / GEN.length));
  const s = (base * GEN.length + i) >>> 0;
  return s === PARK_SEED ? s - GEN.length : s;
}
