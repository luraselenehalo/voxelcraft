import * as THREE from 'three';

export interface TerrainUniforms {
  /** sky-light colour (dim blue at night → white at noon); from Atmosphere.tint */
  uSkyColor: { value: THREE.Color };
  /** warm colour of block light (torches / glowstone / candles) */
  uBlockColor: { value: THREE.Color };
  /** ambient floor so caves / night aren't pure black */
  uMinLight: { value: number };
  /** world→shadow-map matrix (three's DirectionalLight.shadow.matrix) */
  uSunShadowMatrix: { value: THREE.Matrix4 };
  /** RGBA-packed depth target of the sun's shadow camera */
  uSunShadowMap: { value: THREE.Texture };
  /** 0 disables sun shadows (Fast); ~0.45 in Fancy */
  uSunShadowStrength: { value: number };
  /** 1 / shadow-map size, for PCF tap spacing */
  uSunShadowTexel: { value: number };
}

function whiteTexture(): THREE.DataTexture {
  const t = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1, THREE.RGBAFormat);
  t.needsUpdate = true;
  return t;
}

/** Shared uniforms applied to every terrain material (one object, many materials). */
export function createTerrainUniforms(): TerrainUniforms {
  return {
    uSkyColor: { value: new THREE.Color(1, 1, 1) },
    uBlockColor: { value: new THREE.Color(1.0, 0.78, 0.5) },
    uMinLight: { value: 0.035 },
    uSunShadowMatrix: { value: new THREE.Matrix4() },
    uSunShadowMap: { value: whiteTexture() },
    uSunShadowStrength: { value: 0 },
    uSunShadowTexel: { value: 1 / 2048 },
  };
}

const VERT_PARS = `uniform mat4 uSunShadowMatrix;
varying vec4 vSunShadowCoord;
`;

const FRAG_PARS = `uniform vec3 uSkyColor;
uniform vec3 uBlockColor;
uniform float uMinLight;
uniform sampler2D uSunShadowMap;
uniform float uSunShadowStrength;
uniform float uSunShadowTexel;
varying vec4 vSunShadowCoord;
// matches three's packDepthToRGBA (UnpackFactors)
float vc_unpackDepth(vec4 v) {
  return dot(v, vec4(0.99609375 / 16777216.0, 0.99609375 / 65536.0, 0.99609375 / 256.0, 0.99609375));
}
float vc_sunShadow() {
  vec3 c = vSunShadowCoord.xyz / vSunShadowCoord.w;
  if (c.z > 1.0 || c.x < 0.0 || c.x > 1.0 || c.y < 0.0 || c.y > 1.0) return 1.0;
  float bias = 0.0009;
  float lit = 0.0;
  // explicit LOD 0: the shadow map has no mipmaps, and this avoids implicit
  // derivative (gradient) instructions inside the loop that some drivers warn about
  for (int yy = -1; yy <= 1; yy++) {
    for (int xx = -1; xx <= 1; xx++) {
      vec2 off = vec2(float(xx), float(yy)) * uSunShadowTexel;
      float d = vc_unpackDepth(textureLod(uSunShadowMap, c.xy + off, 0.0));
      lit += d >= c.z - bias ? 1.0 : 0.0;
    }
  }
  return lit / 9.0;
}
// gentle ramp: keeps contrast Minecraft-like (low light dim, high light full)
float vc_ramp(float l) { return l * (l * 0.55 + 0.45); }
`;

// reinterpret the baked vertex colour: r = ambient (face shade·AO), g = sky, b = block
const COLOR_FRAGMENT = `
  float vcSky = vc_ramp(vColor.g);
  float vcBlock = vc_ramp(vColor.b);
  float vcShadow = 1.0;
  if (uSunShadowStrength > 0.0) vcShadow = 1.0 - uSunShadowStrength * (1.0 - vc_sunShadow());
  vec3 vcSkyTerm = uSkyColor * (vcSky * vcShadow);
  vec3 vcBlockTerm = uBlockColor * vcBlock;
  vec3 vcLight = max(max(vcSkyTerm, vcBlockTerm), vec3(uMinLight));
  diffuseColor.rgb *= vColor.r * vcLight;
`;

/**
 * Patches a terrain MeshBasicMaterial so the baked vertex light (sky + block) is
 * combined with the day/night sky colour and warm block-light colour, plus an
 * optional sun-shadow term sampled from the directional shadow map (Fancy mode).
 * Cheap: no per-pixel light loop — just the lightmap combine and a 3×3 PCF tap.
 */
export function patchTerrainMaterial(mat: THREE.Material, u: TerrainUniforms): void {
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, u);
    shader.vertexShader =
      VERT_PARS +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\n  vSunShadowCoord = uSunShadowMatrix * (modelMatrix * vec4(transformed, 1.0));',
      );
    shader.fragmentShader =
      FRAG_PARS + shader.fragmentShader.replace('#include <color_fragment>', COLOR_FRAGMENT);
  };
  mat.needsUpdate = true;
}
