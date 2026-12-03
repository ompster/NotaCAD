// Two screenshots count as the same picture if no pixel differs by more than a rounding step.
// The graded backdrop is composited with a shade of noise that byte comparison would trip on.
export const same = (page, a, b) => page.evaluate(async ([a, b]) => {
  const pixels = async (data) => {
    const image = new Image();
    image.src = `data:image/png;base64,${data}`;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.width; canvas.height = image.height;
    const g = canvas.getContext('2d');
    g.drawImage(image, 0, 0);
    return g.getImageData(0, 0, image.width, image.height).data;
  };
  const [p, q] = [await pixels(a), await pixels(b)];
  return p.length === q.length && p.every((v, i) => Math.abs(v - q[i]) <= 3);
}, [a.toString('base64'), b.toString('base64')]);
