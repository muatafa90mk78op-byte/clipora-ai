// Living light: folds of lit silk drawn with WebGL, in the site's own colors.
// silk(canvas) starts it and returns a stop function. It draws at a reduced size, only while on screen,
// and holds one still frame for people who prefer less motion. Without WebGL the CSS gradient behind it stays.
const FRAG = `precision highp float;
uniform vec2 r, ptr; uniform float t, lite, side, near; uniform vec3 bg, a, b, c;
float hash(vec2 p){ return fract(sin(dot(p, vec2(12.9898,78.233))) * 43758.5453); }
// height of the cloth at a point: long folds bent by slower, larger ones
float cloth(vec2 p){
  float s = t * .055;
  p += .42 * vec2(sin(p.y * 1.25 + s * 2.1), cos(p.x * 1.05 - s * 1.6));
  p += .24 * vec2(sin(p.y * 2.3 - s * 1.7 + 1.3), cos(p.x * 2.1 + s * 1.9));
  float d = p.x * .82 + p.y * 1.12;
  return .62 * sin(d * 2.7 + s * 3.) + .3 * sin(d * 6.2 - p.x * 1.4 + s * 2.) + .13 * sin(d * 13. + p.y * 3.1 + sin(p.x * 2.4) * 1.3) + .03 * sin(d * 31. + p.x * 5.);
}
void main(){
  vec2 uv = gl_FragCoord.xy / r;
  vec2 p = (gl_FragCoord.xy * 2. - r) / min(r.x, r.y * 1.25);
  p.x *= side;
  float e = .006, h = cloth(p);
  vec3 n = normalize(vec3(h - cloth(p + vec2(e, 0.)), h - cloth(p + vec2(0., e)), e * 2.6));
  // The pointer carries a second lamp: folds near it turn towards it.
  vec2 to = ptr * vec2(side, 1.) - p; float lamp = near * exp(-dot(to, to) * 1.6);
  vec3 l1 = normalize(vec3(-.55, .65, .55) + vec3(to * .9, .35) * lamp), l2 = normalize(vec3(.8, -.2, .45));
  float dif = max(dot(n, l1), 0.), rim = max(dot(n, l2), 0.);
  float sp = pow(max(dot(reflect(-l1, n), vec3(0., 0., 1.)), 0.), 30.);
  float m = .5 + .5 * sin(p.x * .8 - p.y * .7 + h * .7 + t * .05 - .5);
  float g = smoothstep(.6, .92, m), k = smoothstep(.66, .97, .5 + .5 * sin(p.y * 1.1 + p.x * .6 + h * .6 - t * .04 + 2.6));
  vec3 cream = vec3(1., .93, .8);
  // Colors meet through a pale sheen, never through a muddy half-tone.
  vec3 col = mix(a, b, g) + cream * g * (1. - g) * .3;
  col = mix(col, c, k) + cream * k * (1. - k) * .15;
  // Shade falls to a neighbouring jewel tone (coral to wine, teal to sapphire), so dark folds never go brown. Greys stay grey.
  float sat = max(col.r, max(col.g, col.b)) - min(col.r, min(col.g, col.b));
  col = mix(col * mix(vec3(1.), vec3(.82, .5, 1.3), min(sat * 1.3, 1.) * (1. - lite)), col, smoothstep(.1, .8, dif));
  vec3 lit = col * .035 + col * 3.3 * pow(dif, 2.6) + a * rim * rim * .55 + mix(col, vec3(1.), .55) * sp * 1.7 + col * lamp * .16;
  lit = 1. - exp(-lit * 1.45);
  lit = max(mix(vec3(dot(lit, vec3(.3, .59, .11))), lit, 1.38), 0.);
  vec3 day = mix(bg, col, .2 + .62 * dif * dif) + vec3(1.) * sp * .35;
  vec3 o = mix(lit, day, lite);
  o += (hash(gl_FragCoord.xy) - .5) * .022;
  gl_FragColor = vec4(o, 1.);
}`;

export function silk(canvas, { still = false, onframe = null } = {}) {
  const gl = canvas.getContext('webgl', { antialias: false, alpha: false, powerPreference: 'low-power', preserveDrawingBuffer: still });
  if (!gl) return () => {};
  const sh = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); return s; };
  const pr = gl.createProgram();
  gl.attachShader(pr, sh(gl.VERTEX_SHADER, 'attribute vec2 p; void main(){ gl_Position = vec4(p, 0., 1.); }'));
  gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, FRAG));
  gl.linkProgram(pr);
  if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) return () => {};
  gl.useProgram(pr);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0); gl.bindAttribLocation(pr, 0, 'p'); gl.vertexAttribPointer(gl.getAttribLocation(pr, 'p'), 2, gl.FLOAT, false, 0, 0);
  const u = (n) => gl.getUniformLocation(pr, n);
  const U = { r: u('r'), t: u('t'), lite: u('lite'), side: u('side'), ptr: u('ptr'), near: u('near'), bg: u('bg'), a: u('a'), b: u('b'), c: u('c') };

  // Any CSS color the palette uses, read as three numbers.
  const probe = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  const rgb = (name) => {
    probe.fillStyle = '#000'; probe.fillStyle = getComputedStyle(canvas).getPropertyValue(name).trim() || '#000';
    probe.fillRect(0, 0, 1, 1); return [...probe.getImageData(0, 0, 1, 1).data].slice(0, 3).map((v) => v / 255);
  };
  const paint = () => {
    gl.uniform3fv(U.bg, rgb('--bg')); gl.uniform3fv(U.a, rgb('--silk-1')); gl.uniform3fv(U.b, rgb('--silk-2')); gl.uniform3fv(U.c, rgb('--silk-3'));
    gl.uniform1f(U.lite, document.documentElement.dataset.theme === 'light' ? 1 : 0);
    gl.uniform1f(U.side, document.documentElement.dir === 'rtl' ? 1 : -1);
  };
  const size = () => {
    const w = canvas.clientWidth; const hh = canvas.clientHeight; if (!w || !hh) return;
    const k = Math.min(1, 1100 / Math.max(w, hh));
    canvas.width = Math.round(w * k); canvas.height = Math.round(hh * k);
    gl.viewport(0, 0, canvas.width, canvas.height); gl.uniform2f(U.r, canvas.width, canvas.height);
  };
  const hold = still || matchMedia('(prefers-reduced-motion: reduce)').matches;
  let raf = 0; let seen = true; let last = 0; let dead = false;
  // Pointer in cloth space, eased so the light glides behind the hand.
  const at = { x: 0, y: 0, n: 0 }; const go = { x: 0, y: 0, n: 0 };
  const track = (e) => {
    const b = canvas.getBoundingClientRect(); const m = Math.min(b.width, b.height * 1.25);
    go.n = e.clientX >= b.left && e.clientX <= b.right && e.clientY >= b.top && e.clientY <= b.bottom ? 1 : 0;
    if (go.n) { go.x = ((e.clientX - b.left) * 2 - b.width) / m; go.y = (b.height - (e.clientY - b.top) * 2) / m; if (at.n < .02) { at.x = go.x; at.y = go.y; } }
  };
  if (!hold && matchMedia('(hover: hover)').matches) document.addEventListener('pointermove', track, { passive: true });
  const draw = (ms) => { for (const k in at) at[k] += (go[k] - at[k]) * .07; gl.uniform2f(U.ptr, at.x, at.y); gl.uniform1f(U.near, at.n); gl.uniform1f(U.t, 14 + (hold ? 0 : ms / 1000)); gl.drawArrays(gl.TRIANGLES, 0, 3); };
  // 30 frames a second is enough for cloth this slow, and half the work.
  const still1 = () => { draw(hold ? 0 : last); onframe?.(canvas); };
  const loop = (ms) => { if (!canvas.isConnected) return stop(); if (ms - last > 31) { last = ms; draw(ms); } raf = requestAnimationFrame(loop); };
  const run = () => { cancelAnimationFrame(raf); if (dead) return; if (hold) still1(); else if (seen && !document.hidden) raf = requestAnimationFrame(loop); };
  const ro = new ResizeObserver(() => { size(); still1(); }); ro.observe(canvas);
  const io = new IntersectionObserver(([e]) => { seen = e.isIntersecting; run(); }); io.observe(canvas);
  const mo = new MutationObserver(() => { paint(); still1(); }); mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-palette', 'dir'] });
  document.addEventListener('visibilitychange', run);
  function stop() { dead = true; cancelAnimationFrame(raf); ro.disconnect(); io.disconnect(); mo.disconnect(); document.removeEventListener('pointermove', track); document.removeEventListener('visibilitychange', run); gl.getExtension('WEBGL_lose_context')?.loseContext(); }
  paint(); size(); run();
  return stop;
}
