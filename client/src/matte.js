// Lambert shading plus the faint, nearly view-independent reflection that a
// rough PBR surface gets from the sun and sky. Visually it matches
// MeshStandardMaterial at roughness ~0.9-1 for a fraction of the GPU cost.
const SHEEN = 0.085;

export function addSheen(mat) {
  const prev = mat.onBeforeCompile;
  const prevKey = mat.customProgramCacheKey;
  mat.onBeforeCompile = (sh, r) => {
    prev?.call(mat, sh, r);
    sh.fragmentShader = sh.fragmentShader.replace(
      '#include <aomap_fragment>',
      `#include <aomap_fragment>
      // light arriving per unit albedo, times a rough dielectric's reflectance,
      // which only really shows at grazing angles
      float sheenF = pow(1.0 - saturate(dot(geometryNormal, geometryViewDir)), 4.0) * ${SHEEN.toFixed(3)};
      reflectedLight.directDiffuse += (reflectedLight.directDiffuse + reflectedLight.indirectDiffuse)
        / max(diffuseColor.rgb, vec3(0.04)) * sheenF;`,
    );
  };
  // keep the wind flag the asset loader checks
  if (prev?.wind) mat.onBeforeCompile.wind = true;
  mat.customProgramCacheKey = () => `sheen|${prevKey ? prevKey.call(mat) : ''}`;
  return mat;
}
