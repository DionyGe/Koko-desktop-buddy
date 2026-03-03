const { nativeImage } = require('electron');

function createTrayIcon() {
  // Create a 32x32 (16pt @2x) tray icon as raw RGBA pixels
  const size = 32;
  const buf = Buffer.alloc(size * size * 4, 0); // RGBA

  function setPixel(x, y, r, g, b, a = 255) {
    if (x < 0 || x >= size || y < 0 || y >= size) return;
    const i = (y * size + x) * 4;
    buf[i] = r; buf[i + 1] = g; buf[i + 2] = b; buf[i + 3] = a;
  }

  function fillCircle(cx, cy, radius, r, g, b, a = 255) {
    for (let dy = -radius; dy <= radius; dy++) {
      for (let dx = -radius; dx <= radius; dx++) {
        if (dx * dx + dy * dy <= radius * radius) {
          setPixel(Math.round(cx + dx), Math.round(cy + dy), r, g, b, a);
        }
      }
    }
  }

  // Pink hair/head
  fillCircle(16, 12, 9, 255, 182, 193);
  // Left horn
  fillCircle(9, 3, 2, 232, 160, 171);
  fillCircle(10, 5, 2, 232, 160, 171);
  // Right horn
  fillCircle(23, 3, 2, 232, 160, 171);
  fillCircle(22, 5, 2, 232, 160, 171);
  // Face
  fillCircle(16, 13, 7, 253, 232, 208);
  // Eyes
  fillCircle(13, 12, 2, 76, 175, 80);
  fillCircle(19, 12, 2, 76, 175, 80);
  fillCircle(13, 12, 1, 51, 51, 51);
  fillCircle(19, 12, 1, 51, 51, 51);
  // Smile
  setPixel(14, 16, 51, 51, 51);
  setPixel(15, 17, 51, 51, 51);
  setPixel(16, 17, 51, 51, 51);
  setPixel(17, 17, 51, 51, 51);
  setPixel(18, 16, 51, 51, 51);
  // Body/dress
  for (let y = 21; y < 30; y++) {
    const halfW = 4 + Math.floor((y - 21) * 0.5);
    for (let x = 16 - halfW; x <= 16 + halfW; x++) {
      setPixel(x, y, 211, 47, 47);
    }
  }

  const icon = nativeImage.createFromBuffer(buf, { width: size, height: size });
  return icon.resize({ width: 16, height: 16 });
}

module.exports = { createTrayIcon };
