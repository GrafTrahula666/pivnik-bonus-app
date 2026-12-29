// Scenery moves at fractional offsets. Average a pixel footprint once at
// load time so fine lines do not pulse as they cross the display grid.
// Keep the venue signs a little sharper than the distant waterfront.
const planes = {
  'street-0': [1136, 350, 0.15],
  'street-1': [1136, 350, 0.15],
  'street-2': [1248, 354, 0.12],
  'street-3': [1248, 410, 0.1],
  'street-4': [1376, 390, 0.09],
  'shrimp-after': [296, 390, 0.09],
  'street-5': [1376, 390, 0.09],
  'final-engels': [1300, 480, 0.09],
  'final-sosnovka': [1404, 480, 0.07],
  'final-places-a': [1260, 480, 0.07],
  'final-places-b': [1260, 480, 0.07],
  'final-places-c': [1180, 480, 0.056],
  'final-places-d': [1260, 480, 0.07],
  'final-places-f': [1404, 480, 0.07],
  'final-square': [1152, 648, 0.07],
  'roof-yard2': [1260, 514, 0.06],
  'roof-clinic': [1248, 354, 0.12],
  'roof-udelnaya': [1000, 563, 0.09],
  'roof-honey': [1000, 563, 0.09],
  'roof-pivnik': [1000, 563, 0.09],
  'roof-mansard': [960, 540, 0.08],
  'roof-roof': [960, 540, 0.08],
  'roof-fort': [960, 540, 0.06],
  yard: [816, 459, 0.13],
  facade: [816, 459, 0.13],
  floor: [816, 153, 0.05],
  rim: [816, 46, 0],
};

// The original atlas also contains enemies. Only copy the scenery, with
// gutters between frames. The walkway is compressed most on its vertical axis.
const details = {
  tree: [4, 4, 218, 236],
  lamp: [230, 4, 132, 162],
  crates: [370, 4, 116, 65],
  arrow: [370, 77, 62, 51],
  arch: [494, 4, 344, 194],
  drift: [230, 206, 279, 47],
  iron: [4, 261, 142, 24],
  wood: [154, 261, 142, 24],
  stripe: [304, 261, 142, 24],
};

function surface(width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas.getContext('2d');
}

function sample(ctx, image, [sx, sy, sw, sh], [x, y, w, h], haze) {
  const dx = (sw / w) * 0.26,
    dy = (sh / h) * 0.26;
  ctx.save();
  ctx.imageSmoothingEnabled = true;
  ctx.globalCompositeOperation = 'lighter';
  ctx.globalAlpha = 0.25;
  // Sample inside the source bounds, including on browsers without
  // imageSmoothingQuality. Premultiplied samples keep alpha edges clean.
  for (const left of [0, dx * 2]) {
    for (const top of [0, dy * 2]) {
      ctx.drawImage(image, sx + left, sy + top, sw - dx * 2, sh - dy * 2, x, y, w, h);
    }
  }
  if (haze) {
    ctx.globalCompositeOperation = 'source-atop';
    ctx.globalAlpha = haze;
    ctx.fillStyle = '#acc3df';
    ctx.fillRect(x, y, w, h);
  }
  ctx.restore();
}

export function preparePlane(textures, key, frames) {
  if (!Object.hasOwn(planes, key)) return;
  const [w, h, haze] = planes[key];
  const ctx = surface(w, h);
  if (!ctx) return;
  const image = textures.get(key).getSourceImage();
  const rect = [0, 0, w, h];
  if (key === 'final-places-d') {
    // Keep the real shop signs clear of the upper rail, continuing the same
    // painted snow down to the shared pavement instead of exposing a seam.
    const end = Math.floor(image.height * 0.868);
    sample(ctx, image, [0, 0, image.width, end], [0, 0, w, 364], haze);
    sample(
      ctx,
      image,
      [0, end - 1, image.width, image.height - end + 1],
      [0, 364, w, h - 364],
      haze
    );
  } else sample(ctx, image, [0, 0, image.width, image.height], rect, haze);
  if (key === 'shrimp-after') {
    // Feather the two edges where the scorched entrance meets the facade.
    ctx.globalCompositeOperation = 'destination-in';
    const edge = ctx.createLinearGradient(0, 0, w, 0);
    edge.addColorStop(0, 'transparent');
    edge.addColorStop(0.06, 'black');
    edge.addColorStop(0.94, 'black');
    edge.addColorStop(1, 'transparent');
    ctx.fillStyle = edge;
    ctx.fillRect(0, 0, w, h);
  }
  if (key === 'final-engels' || key === 'final-sosnovka' || key.startsWith('final-places-')) {
    // Smooth joins with the passing skyline and the underlying snow, once at load.
    ctx.globalCompositeOperation = 'destination-in';
    const bottom = ctx.createLinearGradient(0, h - 54, 0, h);
    bottom.addColorStop(0, 'black');
    bottom.addColorStop(1, 'transparent');
    ctx.fillStyle = bottom;
    ctx.fillRect(0, 0, w, h);
    const edge = ctx.createLinearGradient(0, 0, w, 0);
    // Crossfade over the preceding, fully opaque panel. Keep the centre
    // and right side legible, including the two groups along the promenade.
    const inset =
      key === 'final-sosnovka'
        ? 105
        : key === 'final-places-f'
          ? 138
          : key === 'final-places-d'
            ? 100
            : key === 'final-places-b'
              ? 86
              : 0;
    edge.addColorStop(inset / w, key === 'final-places-a' ? 'black' : 'transparent');
    const spread =
      key === 'final-engels'
        ? 40
        : key === 'final-places-d'
          ? 87
          : key === 'final-places-b'
            ? 121
            : 164;
    edge.addColorStop((inset + spread) / w, 'black');
    if (key !== 'final-engels') {
      edge.addColorStop(1 - 20 / w, 'black');
      edge.addColorStop(1, 'transparent');
    }
    ctx.fillStyle = edge;
    ctx.fillRect(0, 0, w, h);
  }
  // Release the full-size texture before any game objects use it.
  textures.remove(key);
  textures.addImage(key, ctx.canvas);
  if (frames?.[key]) frames[key] = { ...frames[key], rect };
}

export function prepareDetails(textures, frames) {
  const ctx = surface(846, 289);
  if (!ctx) return;
  const image = textures.get('street-atlas').getSourceImage();
  for (const [name, rect] of Object.entries(details)) {
    const platform = name === 'iron' || name === 'wood' || name === 'stripe';
    sample(ctx, image, frames[name].rect, rect, platform ? 0 : 0.08);
  }
  const page = 'street-decor';
  const texture = textures.addImage(page, ctx.canvas);
  for (const [name, rect] of Object.entries(details)) {
    texture.add(name, 0, ...rect);
    frames[name] = { ...frames[name], page, rect };
  }
  return page;
}
