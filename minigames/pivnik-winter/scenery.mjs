// Scenery moves at fractional offsets. Average a pixel footprint once at
// load time so fine lines do not pulse as they cross the display grid.
// Keep the venue signs a little sharper than the distant waterfront.
const planes = {
  'street-0': [1136, 350, 0.15],
  'street-1': [1136, 350, 0.15],
  'street-2': [1248, 354, 0.12],
  'street-3': [1248, 410, 0.1],
  'street-4': [1376, 390, 0.09],
  'street-5': [1376, 390, 0.09],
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
  sample(ctx, image, [0, 0, image.width, image.height], rect, haze);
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
