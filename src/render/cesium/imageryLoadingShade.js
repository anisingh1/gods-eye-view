import { CustomShader, UniformType } from 'cesium';

/**
 * Google models draw before their draped imagery is ready. HAS_IMAGERY is
 * defined by Cesium's imagery stage only once those textures can be drawn.
 */
export function createImageryLoadingShade(report) {
  let owner = null;
  let shader = null;
  const conflicts = new WeakSet();

  function clear() {
    if (owner && !owner.isDestroyed?.() && owner.customShader === shader)
      owner.customShader = undefined;
    if (shader && !shader.isDestroyed()) shader.destroy();
    owner = null;
    shader = null;
  }

  return {
    sync(tileset, opacity) {
      if (tileset?.isDestroyed?.() || !(opacity > 0)) tileset = null;
      if (owner !== tileset || (owner && owner.customShader !== shader))
        clear();
      if (!tileset) return;
      if (!shader) {
        if (tileset.customShader) {
          if (!conflicts.has(tileset)) {
            conflicts.add(tileset);
            report(
              new Error(
                'Night loading shade cannot replace an existing tileset shader',
              ),
            );
          }
          return;
        }
        shader = new CustomShader({
          uniforms: {
            u_loadingNightOpacity: { type: UniformType.FLOAT, value: opacity },
          },
          fragmentShaderText: `
            void fragmentMain(FragmentInput fsInput, inout czm_modelMaterial material) {
              #ifndef HAS_IMAGERY
              vec3 normalWC = normalize(fsInput.attributes.positionWC *
                vec3(1.0, 1.0, 1.0067394967422765));
              float dusk = clamp(-dot(normalWC, czm_sunDirectionWC) / 0.1045284633, 0.0, 1.0);
              float light = 1.0 - u_loadingNightOpacity * smoothstep(0.0, 1.0, dusk);
              material.diffuse *= light;
              material.emissive *= light;
              #endif
            }
          `,
        });
        owner = tileset;
        owner.customShader = shader;
      } else {
        shader.setUniform('u_loadingNightOpacity', opacity);
      }
    },
    destroy: clear,
  };
}
