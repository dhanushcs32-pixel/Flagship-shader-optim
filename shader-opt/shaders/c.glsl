#version 300 es
precision highp float;

uniform vec2 uResolution;
uniform float uTime;
uniform int uSteps;
uniform int uOctaves;
uniform vec3 uSunDir;

out vec4 fragColor;

// Deliberately broken variant: must be rejected by the SSIM visual gate.
void main() {
  vec2 uv = gl_FragCoord.xy / uResolution;
  float band = step(0.5, fract(uv.x * 6.0 + uTime * 0.1));
  fragColor = vec4(mix(vec3(0.9, 0.2, 0.4), vec3(0.1, 0.8, 0.6), band), 1.0);
}
