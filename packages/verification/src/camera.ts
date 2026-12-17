// Did the camera move? (issue #22) The outlines of a render are laid over those of its source at
// many sizes and places; the one at which they agree best says how the framing changed, if it did.
import type { CameraReport } from "./framing.ts";
import { BLANK, outlineMaps, PLANTING, type OutlineMaps } from "./structure.ts";

// The numbers below were tuned on copies of the sample building's two views
// (evals/fixtures/sample-building) and of the garden side in docs/design/redesign/assets: recoloured,
// framed differently, and covered with more and more invented texture until the outlines drowned.
// No photographic render of a real design was among them: when the owner's examples exist
// (evals/local/calibration/), check the numbers on those.

/**
 * How far the framing may be off before the camera counts as moved: the starting point given in the
 * issue, kept because it separates the examples. Copies 4 % larger or 3 % of the width away passed,
 * plain copies 7 % larger or 7 % away were detected.
 */
const SCALE_TOLERANCE = 0.05;
const SHIFT_TOLERANCE = 0.05;
/**
 * Below this agreement (a correlation: 1 is the same outlines, 0 is chance) nothing was lined up.
 * Two different views, and copies whose outlines had drowned, reach 0.32 somewhere by chance;
 * roughened copies that were placed rightly had 0.36 to 0.72, plain copies 0.91 and more.
 */
const LINED_UP = 0.35;
/**
 * How much better the moved framing must agree than the unmoved one, so that a row of equal windows
 * one window further along is not taken for a moved camera. Copies 7 % larger or away were 0.18 to
 * 0.66 better.
 */
const CLEARLY_BETTER = 0.1;

/** The framings tried: about 0.72 to 1.38 times the size, and up to about a fifth of the width away. */
const SCALE_STEPS = { ratio: 1.03, each: 11 };
const SHIFT_STEPS = { pixels: 5, each: 15 };
/** The framings that count as unmoved when the two are compared: within half the tolerances. */
const UNMOVED = { scales: [0.98, 1, 1.02], pixels: 2, each: 5 };
/** The wide search uses few points and the fine one more: together about 20 million lookups. */
const ROUGH_POINTS = 600;
const FINE_POINTS = 2500;
/** How many of the sizes found by the wide search are looked at closely. */
const CLOSER_LOOKS = 5;
/** With less of the source than this inside the frame, an agreement says too little. */
const MIN_IN_FRAME = 0.4;

/** A framing in pixels of the outline maps, and how well the outlines agree there, from -1 to 1. */
type Fit = { scale: number; x: number; y: number; agreement: number };
type Fitting = (scale: number, x: number, y: number) => Fit;

/**
 * Evenly chosen points of the source, from the centre of the frame, with the outline value at each.
 * Planting is left out, and so is blank background away from any outline, where the render may show
 * a sky; the outline of the building against that background counts.
 */
function comparedPoints({ width, height, source, unlike }: OutlineMaps, most: number) {
  const compared: number[] = [];
  source.forEach((value, i) => {
    if (unlike[i] !== PLANTING && !(unlike[i] === BLANK && value === 0)) compared.push(i);
  });
  const count = Math.min(most, compared.length);
  const points = { count, x: new Float32Array(count), y: new Float32Array(count), value: new Float32Array(count) };
  for (let n = 0; n < count; n++) {
    const i = compared[Math.floor((n * compared.length) / count)]!; // n < count, so it is in the list
    points.x[n] = (i % width) - width / 2;
    points.y[n] = Math.floor(i / width) - height / 2;
    points.value[n] = source[i]!;
  }
  return points;
}

/** Measures a framing: the correlation of the source's outlines with the render's where the framing puts them. */
function fitting(maps: OutlineMaps, most: number): Fitting {
  const { width, height, render } = maps;
  const points = comparedPoints(maps, most);
  return (scale, shiftX, shiftY) => {
    let n = 0, a = 0, b = 0, aa = 0, bb = 0, ab = 0;
    for (let i = 0; i < points.count; i++) {
      const x = Math.round(points.x[i]! * scale + width / 2 + shiftX), y = Math.round(points.y[i]! * scale + height / 2 + shiftY);
      if (x < 0 || y < 0 || x >= width || y >= height) continue;
      const p = points.value[i]!, q = render[y * width + x]!;
      n++; a += p; b += q; aa += p * p; bb += q * q; ab += p * q;
    }
    const variances = n > 0 ? (aa - (a * a) / n) * (bb - (b * b) / n) : 0;
    // Without any outline on one side there is nothing to agree.
    const comparable = n > points.count * MIN_IN_FRAME && variances > 1e-9;
    return { scale, x: shiftX, y: shiftY, agreement: comparable ? (ab - (a * b) / n) / Math.sqrt(variances) : 0 };
  };
}

const better = (a: Fit, b: Fit) => (b.agreement > a.agreement ? b : a);

/** The best of the framings around `from`: every given scale at every shift of a grid of `pixels`, `each` steps to each side. */
function bestAround(fit: Fitting, from: Fit, scales: readonly number[], pixels: number, each: number): Fit {
  let best = from;
  for (const scale of scales) {
    for (let y = -each; y <= each; y++) for (let x = -each; x <= each; x++) best = better(best, fit(scale, from.x + x * pixels, from.y + y * pixels));
  }
  return best;
}

/** Climbs from a framing to the best one near it, in ever smaller steps. */
function climb(fit: Fitting, from: Fit): Fit {
  let best = fit(from.scale, from.x, from.y);
  for (const [step, pixels] of [[0.01, 2], [0.005, 1]] as const) {
    for (;;) {
      const next = bestAround(fit, best, [best.scale - step, best.scale, best.scale + step], pixels, 1);
      if (next === best) break;
      best = next;
    }
  }
  return best;
}

/**
 * Whether a render shows its source from the same camera, and how its framing changed. A render in
 * which nothing can be lined up with the source is no evidence of a moved camera. Like
 * `compareStructure`, it looks at both pictures in the source's proportions.
 */
export async function checkCamera(sourcePath: string, renderPath: string): Promise<CameraReport> {
  const maps = await outlineMaps(sourcePath, renderPath);
  const rough = fitting(maps, ROUGH_POINTS);
  const fine = fitting(maps, FINE_POINTS);

  const candidates = Array.from({ length: 2 * SCALE_STEPS.each + 1 }, (_, i) => {
    const scale = SCALE_STEPS.ratio ** (i - SCALE_STEPS.each);
    return bestAround(rough, rough(scale, 0, 0), [scale], SHIFT_STEPS.pixels, SHIFT_STEPS.each);
  }).sort((a, b) => b.agreement - a.agreement).slice(0, CLOSER_LOOKS);
  const unmoved = bestAround(fine, fine(1, 0, 0), UNMOVED.scales, UNMOVED.pixels, UNMOVED.each);
  const best = [unmoved, ...candidates].map((candidate) => climb(fine, candidate)).reduce(better);
  if (best.agreement < LINED_UP) return { moved: false, scale: 1, shiftX: 0, shiftY: 0 };

  const [shiftX, shiftY] = [best.x / maps.width, best.y / maps.width];
  const away = Math.abs(best.scale - 1) > SCALE_TOLERANCE || Math.hypot(shiftX, shiftY) > SHIFT_TOLERANCE;
  return {
    moved: away && best.agreement - unmoved.agreement > CLEARLY_BETTER,
    scale: Number(best.scale.toFixed(3)), shiftX: Number(shiftX.toFixed(3)), shiftY: Number(shiftY.toFixed(3)),
  };
}
