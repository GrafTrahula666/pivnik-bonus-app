// The last panorama is wider than the play area. Register the middle of
// the pub sign (source x=1084) with the existing replay/aim anchor (1052).
export const facadeInset = Math.round((1084 * 1642) / 1536) - 1052;
export const lastPan = 8880 - facadeInset;

export const balconyFrames = {
  balconyDoor: {
    page: 'granny-balcony',
    rect: [0, 0, 384, 171],
    pivot: [0.5, 1],
    size: [246, 118],
  },
  balconyRail: {
    page: 'granny-balcony',
    rect: [0, 169, 384, 87],
    pivot: [0.5, 0],
    size: [246, 60],
  },
};

const cells = [
  [3, 3, 216, 210],
  [224, 3, 215, 210],
  [444, 3, 218, 210],
  [666, 3, 220, 210],
  [3, 224, 216, 215],
  [224, 224, 210, 215],
  [435, 224, 231, 215],
  [669, 224, 215, 215],
];
for (const [i, rect] of cells.entries()) {
  balconyFrames['shout' + (i + 1)] = {
    page: 'granny-caricature',
    rect,
    pivot: [0.5, 1],
    size: [Math.round((rect[2] * 108) / rect[3]), 108],
  };
}

// street.mjs releases the egg on beat 33 of the 93-tick cycle.
export function grannyPose(age, ready) {
  if (ready) return 8;
  const beat = age % 93;
  if (beat < 7) return 1;
  if (beat < 14) return 2;
  if (beat < 21) return 3;
  if (beat < 27) return 5;
  if (beat < 33) return 6;
  if (beat < 44) return 7;
  if (beat < 57) return 4;
  return beat < 76 ? 3 : 1;
}
