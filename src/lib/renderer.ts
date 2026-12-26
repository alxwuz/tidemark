import { scenes } from './scenes';

/** Draws one shader scene at a time into a canvas. */
export class Renderer {
  #gl: WebGLRenderingContext;
  #programs = new Map<string, { program: WebGLProgram; time: WebGLUniformLocation | null; res: WebGLUniformLocation | null }>();

  constructor(canvas: HTMLCanvasElement) {
    const gl = canvas.getContext('webgl', {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      powerPreference: 'low-power',
      preserveDrawingBuffer: false,
    });
    if (!gl) throw new Error('WebGL is not available');
    this.#gl = gl;
    const setup = () => {
      this.#programs.clear();
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    };
    setup();
    // The GPU can drop the context, for example after sleep.
    canvas.addEventListener('webglcontextlost', (e) => e.preventDefault());
    canvas.addEventListener('webglcontextrestored', setup);
  }

  #compile(id: string) {
    const gl = this.#gl;
    const scene = scenes.find((s) => s.id === id) ?? scenes[0];
    const program = gl.createProgram()!;
    const add = (type: number, source: string) => {
      const shader = gl.createShader(type)!;
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      gl.attachShader(program, shader);
      return shader;
    };
    add(gl.VERTEX_SHADER, 'attribute vec2 a; void main() { gl_Position = vec4(a, 0.0, 1.0); }');
    const fragment = add(gl.FRAGMENT_SHADER, scene.source);
    gl.bindAttribLocation(program, 0, 'a');
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS) && !gl.isContextLost()) {
      throw new Error(`${scene.name}: ${gl.getShaderInfoLog(fragment) || gl.getProgramInfoLog(program)}`);
    }
    const entry = { program, time: gl.getUniformLocation(program, 'uTime'), res: gl.getUniformLocation(program, 'uRes') };
    this.#programs.set(id, entry);
    return entry;
  }

  draw(id: string, time: number) {
    const gl = this.#gl;
    if (gl.isContextLost()) return;
    const { program, time: t, res } = this.#programs.get(id) ?? this.#compile(id);
    gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
    gl.useProgram(program);
    gl.uniform1f(t, time);
    gl.uniform2f(res, gl.drawingBufferWidth, gl.drawingBufferHeight);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  /** Browsers allow only a few live contexts, so give this one back at once. */
  dispose() {
    this.#gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
}

/** Decides which animation frames to draw, for the FPS limit. */
export class Pacer {
  #next = 0;

  /** `cap` of 0 means every frame the display offers. */
  due(now: number, cap: number): boolean {
    if (!cap) return true;
    const step = 1000 / cap;
    // The small allowance absorbs timer jitter on a 60 Hz display.
    if (now < this.#next - 2) return false;
    this.#next = Math.max(this.#next + step, now - step);
    return true;
  }
}
