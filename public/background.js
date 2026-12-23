const palettes = {
  aurora: [0.38, 0.08, 0.92],
  ember: [0.95, 0.25, 0.08],
  midnight: [0.08, 0.38, 0.95],
  frost: [0.35, 0.55, 0.95]
};

const vertexSource = `#version 300 es
in vec2 position;
void main() { gl_Position = vec4(position, 0.0, 1.0); }`;

const fragmentSource = `#version 300 es
precision highp float;
uniform vec2 resolution;
uniform float time;
uniform vec3 tint;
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
  vec2 uv = gl_FragCoord.xy / resolution;
  float y = 1.0 - uv.y;
  float drift = noise4(vec4(uv.x * 2.4, y * 2.2, time * 0.20, time * 0.11));
  float flow = sin(uv.x * 4.0 + y * 3.0 - time * 0.42 + drift * 3.0);
  float wave = 0.08 + 0.12 * sin(uv.x * 5.5 + time * 0.32)
    + 0.045 * sin(uv.x * 11.0 - time * 0.37 + drift * 2.0)
    + 0.12 * drift + 0.025 * flow;
  float bandDistance = (y - wave) / 0.19;
  float lowerDistance = (y - 1.05 - 0.1 * drift) / 0.25;
  float band = exp(-bandDistance * bandDistance);
  float lower = exp(-lowerDistance * lowerDistance) * 0.17;
  vec3 light = tint * (band * (0.48 + drift * 0.5 + 0.10 * flow) + lower);
  color = vec4(light, 1.0);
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
  return (seconds, color) => {
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.uniform2f(resolution, canvas.width, canvas.height);
    gl.uniform1f(clock, seconds);
    gl.uniform3fv(tint, color);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  };
}

export function initBackground(page) {
  const gradient = document.createElement("canvas");
  const dots = document.createElement("canvas");
  gradient.className = "gradient-field";
  dots.className = "jelly-grid";
  gradient.setAttribute("aria-hidden", "true");
  dots.setAttribute("aria-hidden", "true");
  page.prepend(gradient, dots);
  const drawGradient = makeGradient(gradient);
  const context = dots.getContext("2d");
  if (!context) return;
  let width = 0;
  let height = 0;
  let points = [];
  let pointer = null;
  let lastFrame = 0;
  let lastDots = 0;
  let lastTheme;
  let animationTime = 0;
  let currentTint = [...palettes.aurora];
  const resize = () => {
    width = page.clientWidth;
    height = page.clientHeight;
    const ratio = Math.min(devicePixelRatio || 1, 2);
    gradient.width = Math.max(1, Math.round(width * 0.55));
    gradient.height = Math.max(1, Math.round(height * 0.55));
    dots.width = Math.max(1, Math.round(width * ratio));
    dots.height = Math.max(1, Math.round(height * ratio));
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    points = [];
    for (let vertical = 12; vertical < height; vertical += 22) {
      for (let horizontal = 12; horizontal < width; horizontal += 22) {
        points.push({ horizontal, vertical, dx: 0, dy: 0, vx: 0, vy: 0 });
      }
    }
    lastTheme = undefined;
  };
  new ResizeObserver(resize).observe(page);
  resize();
  page.addEventListener("pointermove", event => {
    const bounds = page.getBoundingClientRect();
    pointer = { x: event.clientX - bounds.left, y: event.clientY - bounds.top + page.scrollTop };
  });
  page.addEventListener("pointerleave", () => { pointer = null; });
  const frame = timestamp => {
    requestAnimationFrame(frame);
    if (document.hidden || page.classList.contains("hidden") || !width || !height) {
      lastFrame = timestamp;
      return;
    }
    const delta = Math.min(0.05, (timestamp - lastFrame) / 1000);
    lastFrame = timestamp;
    const theme = document.body.dataset.theme;
    const reduced = document.body.classList.contains("reduce-motion") || matchMedia("(prefers-reduced-motion: reduce)").matches;
    const colored = Boolean(palettes[theme]);
    gradient.style.display = drawGradient && colored ? "block" : "none";
    if (drawGradient && colored && (!reduced || lastTheme !== theme)) {
      if (!reduced) animationTime += delta;
      currentTint = palettes[theme].map((channel, index) =>
        reduced ? channel : currentTint[index] + (channel - currentTint[index]) * (1 - Math.exp(-delta * 7)));
      drawGradient(animationTime, currentTint);
      lastTheme = theme;
    }
    if (timestamp - lastDots < 32) return;
    lastDots = timestamp;
    context.clearRect(0, 0, width, height);
    const light = theme === "light" || theme === "frost";
    context.fillStyle = light ? "#20202a" : "#d6d4e2";
    let moving = false;
    for (const point of points) {
      const distanceX = pointer ? point.horizontal - pointer.x : 0;
      const distanceY = pointer ? point.vertical - pointer.y : 0;
      const distance = Math.hypot(distanceX, distanceY);
      const influence = !reduced && pointer && distance < 125 ? (1 - distance / 125) ** 2 : 0;
      const targetX = influence ? distanceX / Math.max(distance, 1) * influence * 15 : 0;
      const targetY = influence ? distanceY / Math.max(distance, 1) * influence * 15 : 0;
      point.vx = (point.vx + (targetX - point.dx) * 0.19) * 0.72;
      point.vy = (point.vy + (targetY - point.dy) * 0.19) * 0.72;
      point.dx += point.vx;
      point.dy += point.vy;
      moving ||= Math.abs(point.dx) + Math.abs(point.dy) + Math.abs(point.vx) + Math.abs(point.vy) > 0.02;
      context.globalAlpha = 0.12 + influence * 0.23;
      context.beginPath();
      context.arc(point.horizontal + point.dx, point.vertical + point.dy, 1 + influence * 0.45, 0, Math.PI * 2);
      context.fill();
    }
    context.globalAlpha = 1;
    if (reduced && !moving && !pointer) return;
  };
  requestAnimationFrame(frame);
}
