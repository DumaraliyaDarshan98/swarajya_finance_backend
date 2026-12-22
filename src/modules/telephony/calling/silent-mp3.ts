/**
 * A valid MPEG-1 Layer III stream of silence (128 kbps, 44.1 kHz, mono frames),
 * used only by mock mode so the recording pipeline can be exercised end to end.
 */
export function silentMp3(seconds: number): Buffer {
  const frameLength = 417; // floor(144 * 128000 / 44100)
  const framesPerSecond = 44100 / 1152;
  const frames = Math.max(1, Math.round(seconds * framesPerSecond));
  const frame = Buffer.alloc(frameLength, 0);
  frame[0] = 0xff;
  frame[1] = 0xfb; // MPEG-1, Layer III, no CRC
  frame[2] = 0x90; // 128 kbps, 44.1 kHz, no padding
  frame[3] = 0xc4; // mono
  return Buffer.concat(Array.from({ length: frames }, () => frame));
}
