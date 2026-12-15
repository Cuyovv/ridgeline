// Graphics tiers. "Auto" starts from a guess based on the GPU, then steps
// down (never up) whenever the frame rate can't hold ~60 at that tier's
// lowest render scale, and remembers where it settled.
export const TIERS = [
  // shadows:false draws a soft contact shadow under each bike instead
  { name: 'Very low', msaa: false, shadows: false, shadowSize: 512, shadowBox: 30, range: 0.45, grass: 45, fog: 560, resMax: 0.85, resMin: 0.55 },
  { name: 'Low', msaa: false, shadows: true, shadowSize: 1024, shadowBox: 40, range: 0.6, grass: 65, fog: 680, resMax: 1.0, resMin: 0.65 },
  { name: 'Medium', msaa: true, shadows: true, shadowSize: 1024, shadowBox: 55, range: 0.8, grass: 90, fog: 800, resMax: 1.25, resMin: 0.75 },
  { name: 'High', msaa: true, shadows: true, shadowSize: 2048, shadowBox: 70, range: 1, grass: 115, fog: 900, resMax: 1.5, resMin: 0.8 },
];

// best guess before we've measured anything
export function guessTier() {
  let gpu = '';
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    gpu = String(gl.getParameter(dbg ? dbg.UNMASKED_RENDERER_WEBGL : gl.RENDERER) || '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
  } catch {}
  const cores = navigator.hardwareConcurrency || 4;
  const mem = navigator.deviceMemory || 8;
  const lowEnd = /Mali|PowerVR|Adreno \(TM\) [1-5]\d\d|Adreno [1-5]\d\d|SwiftShader|llvmpipe|Intel.*(HD|UHD) Graphics|Intel\(R\) Graphics|Celeron|Pentium/i.test(gpu);
  const midEnd = /Iris|Xe Graphics|Radeon\(TM\) Graphics|Radeon Vega|Adreno|Apple GPU|Apple M/i.test(gpu);
  let tier = lowEnd ? 1 : midEnd ? 2 : 3;
  if (cores <= 4 || mem <= 4) tier = Math.min(tier, 2);
  if (/CrOS/.test(navigator.userAgent)) tier = Math.min(tier, 1);
  return { tier, gpu };
}
