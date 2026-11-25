import { DICE_RECORDINGS, RECORDED_FPS } from './dice.recordings';

// Which recorded throw a roll replays and how long it lasts. Kept apart from
// `dice.throw` so the flat board, drawn where 3D is unavailable, can time a
// roll without downloading the 3D library that module needs for its poses.

/** Every screen derives the same throw from the server's roll. */
export function throwSeed(rollId: number, values: readonly number[]): number {
  return ((rollId * 1_103_515_245) ^ ((values[0] ?? 0) * 12_345) ^ ((values[1] ?? 0) * 2_654_435_761)) >>> 0;
}

/** The recorded throw a seed replays. */
export function throwRecording(seed: number): number {
  return seed % DICE_RECORDINGS.length;
}

/** How long a recorded throw lasts, in milliseconds. */
export function throwDurationMs(recording: number): number {
  return ((DICE_RECORDINGS[recording].frames - 1) / RECORDED_FPS) * 1000;
}
