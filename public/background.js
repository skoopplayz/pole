const palettes = {
  aurora: { tint: [0.38, 0.08, 0.92], invert: 0 },
  ember: { tint: [0.95, 0.25, 0.08], invert: 0 },
  midnight: { tint: [0.08, 0.38, 0.95], invert: 0 },
  frost: { tint: [0.35, 0.55, 0.95], invert: 0 },
  dark: { tint: [0.26, 0.27, 0.34], invert: 0 },
  light: { tint: [0.13, 0.12, 0.09], invert: 1 }
};

const vertexSource = `#version 300 es
in vec2 position;
void main() { gl_Position = vec4(position, 0.0, 1.0); }`;

const fragmentSource = `#version 300 es
precision highp float;
uniform vec2 resolution;
uniform float time;
uniform vec3 tint;
uniform float invert;
out vec4 color;
float hash4(vec4 point) {
  return fract(sin(dot(point, vec4(127.1, 311.7, 74.7, 269.5))) * 43758.5453);
}
float noise4(vec4 point) {
  vec4 cell = floor(point);
  vec4 blend = fract(point);
  blend = blend * blend * (3.0 - 2.0 * blend);
  float result = 0.0;
  for (int corner = 0; corner < 16; corner++) {
    vec4 offset = vec4(float(corner & 1), float((corner >> 1) & 1),
      float((corner >> 2) & 1), float((corner >> 3) & 1));
    vec4 weight = mix(1.0 - blend, blend, offset);
    result += hash4(cell + offset) * weight.x * weight.y * weight.z * weight.w;
  }
  return result;
}
void main() {
  float x = (gl_FragCoord.x - resolution.x) / resolution.y;
  float y = 1.0 - gl_FragCoord.y / resolution.y;
  float drift = noise4(vec4(x * 2.2 + time * 0.16, y * 2.0 - time * 0.05, time * 0.38, time * 0.21));
  float flow = sin(x * 4.0 + y * 4.2 - time * 0.95 + drift * 3.6);
  float wave = 0.10 + 0.15 * sin(x * 5.2 + time * 0.62)
    + 0.06 * sin(x * 11.5 - time * 0.80 + drift * 2.4)
    + 0.16 * drift + 0.035 * flow;
  float bandDistance = (y - wave) / 0.19;
  float lowerDistance = (y - 1.05 - 0.12 * drift) / 0.25;
  float ribbonDistance = (y + 0.15 - 0.14 * sin(x * 3.4 - time * 0.48 + 1.7)) / 0.30;
  float band = exp(-bandDistance * bandDistance);
  float lower = exp(-lowerDistance * lowerDistance) * 0.20;
  float ribbon = exp(-ribbonDistance * ribbonDistance) * (0.35 + 0.30 * drift);
  vec3 light = tint * (band * (0.48 + drift * 0.55 + 0.10 * flow) + lower + ribbon);
  color = vec4(mix(light, clamp(vec3(1.0) - light, 0.0, 1.0), invert), 1.0);
}`;

function makeGradient(canvas) {
  const gl = canvas.getContext("webgl2", { alpha: false, antialias: false });
  if (!gl) return null;
  const compile = (type, source) => {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      gl.deleteShader(shader);
      return null;
    }
    return shader;
  };
  const vertex = compile(gl.VERTEX_SHADER, vertexSource);
  const fragment = compile(gl.FRAGMENT_SHADER, fragmentSource);
  if (!vertex || !fragment) return null;
  const program = gl.createProgram();
  gl.attachShader(program, vertex);
  gl.attachShader(program, fragment);
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
  gl.useProgram(program);
  const buffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  const position = gl.getAttribLocation(program, "position");
  gl.enableVertexAttribArray(position);
  gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);
  const resolution = gl.getUniformLocation(program, "resolution");
  const clock = gl.getUniformLocation(program, "time");
  const tint = gl.getUniformLocation(program, "tint");
  const invert = gl.getUniformLocation(program, "invert");
  return (seconds, color, inverted) => {
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.uniform2f(resolution, canvas.width, canvas.height);
    gl.uniform1f(clock, seconds);
    gl.uniform3fv(tint, color);
    gl.uniform1f(invert, inverted ? 1 : 0);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  };
}

export function initBackground(page) {
  const gradient = document.createElement("canvas");
  gradient.className = "gradient-field";
  gradient.setAttribute("aria-hidden", "true");
  page.prepend(gradient);
  const drawGradient = makeGradient(gradient);
  let width = 0;
  let height = 0;
  let lastFrame = 0;
  let lastTheme;
  let animationTime = 0;
  let currentTint = [...palettes.aurora.tint];
  const resize = () => {
    width = page.clientWidth;
    height = page.clientHeight;
    const ratio = Math.min(devicePixelRatio || 1, 2);
    gradient.width = Math.max(1, Math.round(width * 0.55));
    gradient.height = Math.max(1, Math.round(height * 0.55));
    if (!drawGradient || !width || !height) return;
    const palette = palettes[document.body.dataset.theme];
    if (!palette) return;
    drawGradient(animationTime, currentTint, palette.invert);
    lastTheme = document.body.dataset.theme;
  };
  new ResizeObserver(resize).observe(page);
  resize();
  const frame = timestamp => {
    requestAnimationFrame(frame);
    if (document.hidden || page.classList.contains("hidden") || !width || !height) {
      lastFrame = timestamp;
      return;
    }
    const delta = Math.min(0.05, (timestamp - lastFrame) / 1000);
    lastFrame = timestamp;
    const theme = document.body.dataset.theme;
    const palette = palettes[theme];
    const reduced = document.body.classList.contains("reduce-motion") || matchMedia("(prefers-reduced-motion: reduce)").matches;
    gradient.style.display = drawGradient && palette ? "block" : "none";
    if (drawGradient && palette && (!reduced || lastTheme !== theme)) {
      if (!reduced) animationTime += delta;
      currentTint = palette.tint.map((channel, index) =>
        reduced ? channel : currentTint[index] + (channel - currentTint[index]) * (1 - Math.exp(-delta * 7)));
      drawGradient(animationTime, currentTint, palette.invert);
      lastTheme = theme;
    }
  };
  requestAnimationFrame(frame);
}
