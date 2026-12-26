/**
 * Measurements on the brightness plane of one decoded frame. In Chrome on a computer the plane comes
 * straight from the decoder, without a colour conversion. Other browsers may hand over RGB instead,
 * which changes the numbers slightly.
 */

/** Each frame is also averaged down to this many areas, to compare content without its grain. */
export const AREAS_X = 32;
export const AREAS_Y = 18;
export const AREAS = AREAS_X * AREAS_Y;
/** Area averages are kept as whole numbers of 1/64 level, which halves their size. */
export const AREA_SCALE = 64;

export interface FrameMetrics {
  /** Mean brightness, 0 to 255. */
  brightness: number;
  /** Mean difference to the previous frame, in levels of 255. 0 is an exact copy. */
  change: number;
  /** The same between area averages with overall brightness removed: new content, not grain. */
  jump: number;
  /** Strength of the fine grain, as a standard deviation in levels of 255. */
  noise: number;
  /** Steps at the edges of 8×8 blocks compared with steps inside them. 1 means no visible blocks. */
  blockiness: number;
}

const CHANGE_SAMPLES = 120_000;
const GRAIN_SAMPLES = 400_000;
const BLOCK = 8;
/** Steps count up to this many levels, so that hard edges in the scene don't drown the blocks. */
const STEP_LIMIT = 12;

export class FrameMeter {
  /** Area averages of the frame measured last. */
  readonly areas = new Float32Array(AREAS);
  private readonly before = new Float32Array(AREAS);
  private readonly counts = new Uint32Array(AREAS);
  private readonly step: number;
  private readonly skip: number;
  private readonly columnOfX: Uint8Array;
  private readonly samples: Uint8Array;
  private readonly steps = new Float64Array(BLOCK);
  private readonly stepCounts = new Uint32Array(BLOCK);
  private readonly histogram = new Uint32Array(1021);
  private first = true;

  /** `gridX` and `gridY` say how far the visible picture starts inside the coded one. */
  constructor(
    private readonly width: number,
    private readonly height: number,
    private readonly gridX = 0,
    private readonly gridY = 0,
  ) {
    const pixels = width * height;
    this.step = Math.max(1, Math.round(Math.sqrt(pixels / CHANGE_SAMPLES)));
    this.skip = Math.max(1, Math.ceil(pixels / GRAIN_SAMPLES));
    this.columnOfX = Uint8Array.from({ length: width }, (_, x) => (x * AREAS_X) / width);
    this.samples = new Uint8Array(Math.ceil(width / this.step) * Math.ceil(height / this.step));
  }

  measure(luma: Uint8Array, stride = this.width): FrameMetrics {
    const content = this.compare(luma, stride);
    const noise = this.grain(luma, stride);
    const across = this.edges(luma, stride, 1, this.width, this.height, this.gridX);
    const down = this.edges(luma, 1, stride, this.height, this.width, this.gridY);
    this.first = false;
    return { ...content, noise, blockiness: (across + down) / 2 };
  }

  private compare(luma: Uint8Array, stride: number) {
    const { areas, before, counts, samples, step, columnOfX, width, height } = this;
    before.set(areas);
    areas.fill(0);
    counts.fill(0);
    let n = 0;
    let sum = 0;
    let moved = 0;
    for (let y = 0; y < height; y += step) {
      const row = y * stride;
      const areaRow = Math.floor((y * AREAS_Y) / height) * AREAS_X;
      for (let x = 0; x < width; x += step) {
        const value = luma[row + x];
        const difference = value - samples[n];
        moved += difference < 0 ? -difference : difference;
        samples[n++] = value;
        const area = areaRow + columnOfX[x];
        areas[area] += value;
        counts[area] += 1;
        sum += value;
      }
    }
    let meanBefore = 0;
    let mean = 0;
    for (let i = 0; i < AREAS; i++) {
      if (counts[i]) areas[i] /= counts[i];
      mean += areas[i] / AREAS;
      meanBefore += before[i] / AREAS;
    }
    let jump = 0;
    for (let i = 0; i < AREAS; i++) jump += Math.abs(areas[i] - mean - before[i] + meanBefore);
    return {
      brightness: sum / n,
      change: this.first ? 0 : moved / n,
      jump: this.first ? 0 : jump / AREAS,
    };
  }

  /** Median of how far pixels stand out from their four neighbours. Edges hardly affect a median. */
  private grain(luma: Uint8Array, stride: number): number {
    const { histogram, width, height, skip } = this;
    histogram.fill(0);
    let n = 0;
    for (let y = 1; y < height - 1; y += skip) {
      const row = y * stride;
      for (let x = row + 1; x < row + width - 1; x++) {
        const out = 4 * luma[x] - luma[x - 1] - luma[x + 1] - luma[x - stride] - luma[x + stride];
        histogram[out < 0 ? -out : out] += 1;
      }
      n += Math.max(0, width - 2);
    }
    if (n === 0) return 0;
    // Each whole number k stands for everything from k - 0.5 to k + 0.5, which makes the median
    // continuous even where compression leaves only a few distinct values.
    let below = 0;
    let k = 0;
    while (below + histogram[k] < n / 2) below += histogram[k++];
    const part = (n / 2 - below) / histogram[k];
    const median = k === 0 ? part / 2 : k - 0.5 + part;
    return median / 0.6745 / Math.sqrt(20); // the kernel amplifies white noise by √(16 + 4)
  }

  /** Walks lines of `length` pixels that are `next` apart and compares steps on and off the grid. */
  private edges(
    luma: Uint8Array,
    line: number,
    next: number,
    length: number,
    lines: number,
    offset: number,
  ): number {
    const { steps, stepCounts, skip } = this;
    steps.fill(0);
    stepCounts.fill(0);
    for (let l = 0; l < lines; l += skip) {
      let at = l * line;
      let last = luma[at];
      for (let i = 1; i < length; i++) {
        at += next;
        const value = luma[at];
        const difference = value < last ? last - value : value - last;
        const phase = (i + offset) % BLOCK;
        steps[phase] += difference < STEP_LIMIT ? difference : STEP_LIMIT;
        stepCounts[phase] += 1;
        last = value;
      }
    }
    let inside = 0;
    for (let p = 1; p < BLOCK; p++) inside += steps[p] / Math.max(1, stepCounts[p]) / (BLOCK - 1);
    return inside > 0 ? steps[0] / Math.max(1, stepCounts[0]) / inside : 1;
  }
}
