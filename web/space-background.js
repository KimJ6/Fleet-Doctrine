import * as THREE from "three";
import {
  spaceVertex,
  spaceFragment,
  spaceParameters,
} from "./space-background-shader.js";

// The render target owns the single persistent GPU texture. The generator scene is temporary.
export function createSpaceBackground(renderer, scene, mapSeed) {
  const parameters = spaceParameters(mapSeed),
    fallback = new THREE.Color(0x080e1b);
  let target = null,
    disposed = false,
    picking = false;
  function generate() {
    if (disposed) return;
    const previous = renderer.getRenderTarget(),
      face = renderer.getActiveCubeFace(),
      mip = renderer.getActiveMipmapLevel(),
      viewport = renderer.getViewport(new THREE.Vector4()),
      scissor = renderer.getScissor(new THREE.Vector4()),
      scissorTest = renderer.getScissorTest();
    let next = null;
    const started = performance.now(),
      previousShaderError = renderer.debug.onShaderError;
    renderer.debug.onShaderError = () => {
      throw Error("우주 배경 셰이더 컴파일 실패");
    };
    try {
      for (const size of [1024, 512]) {
        let candidate = null,
          geometry = null,
          material = null;
        try {
          candidate = new THREE.WebGLCubeRenderTarget(size, {
            format: THREE.RGBAFormat,
            type: THREE.UnsignedByteType,
            depthBuffer: false,
            stencilBuffer: false,
            generateMipmaps: true,
            minFilter: THREE.LinearMipmapLinearFilter,
            magFilter: THREE.LinearFilter,
          });
          candidate.texture.colorSpace = THREE.SRGBColorSpace;
          candidate.texture.anisotropy = 1;
          const gl = renderer.getContext();
          if (gl.isContextLost()) throw Error("WebGL context lost");
          const generator = new THREE.Scene();
          geometry = new THREE.BoxGeometry(10, 10, 10);
          material = new THREE.ShaderMaterial({
            vertexShader: spaceVertex,
            fragmentShader: spaceFragment,
            side: THREE.BackSide,
            depthTest: false,
            depthWrite: false,
            toneMapped: false,
            uniforms: {
              seed: { value: parameters.seed % 65521 },
              density: { value: parameters.density },
              brightness: { value: parameters.brightness },
              warp: { value: parameters.warp },
              dust: { value: parameters.dust },
              regions: {
                value: parameters.regions.map((v) => new THREE.Vector4(...v)),
              },
              primaryColor: {
                value: new THREE.Vector3(...parameters.primaryColor),
              },
              secondaryColor: {
                value: new THREE.Vector3(...parameters.secondaryColor),
              },
              baseColor: { value: new THREE.Vector3(...parameters.baseColor) },
            },
          });
          generator.add(new THREE.Mesh(geometry, material));
          const camera = new THREE.CubeCamera(0.1, 100, candidate);
          camera.update(renderer, generator);
          if (gl.isContextLost()) throw Error("WebGL context lost");
          const error = gl.getError();
          if (error !== gl.NO_ERROR) throw Error("WebGL error " + error);
          next = candidate;
          candidate = null;
          break;
        } catch (error) {
          console.warn("우주 배경 생성 실패 (" + size + "):", error);
        } finally {
          geometry?.dispose();
          material?.dispose();
          candidate?.dispose();
        }
      }
    } finally {
      renderer.debug.onShaderError = previousShaderError;
      renderer.setRenderTarget(previous, face, mip);
      renderer.setViewport(viewport);
      renderer.setScissor(scissor);
      renderer.setScissorTest(scissorTest);
    }
    const old = target;
    target = next;
    scene.background = picking ? fallback : (target?.texture ?? fallback);
    scene.backgroundBlurriness = 0;
    old?.dispose();
    return {
      milliseconds: performance.now() - started,
      resolution: target?.width ?? 0,
      coverage: parameters.coverage,
      seed: parameters.seed,
    };
  }
  const initial = generate();
  const restored = () => generate();
  renderer.domElement.addEventListener("webglcontextrestored", restored);
  return {
    initial,
    parameters,
    setPicking(value) {
      picking = value;
      scene.background = picking ? fallback : (target?.texture ?? fallback);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      renderer.domElement.removeEventListener("webglcontextrestored", restored);
      if (scene.background === target?.texture) scene.background = fallback;
      target?.dispose();
      target = null;
    },
  };
}
