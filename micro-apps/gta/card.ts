import streetUrl from './assets/oceanfront.jpg';
import portraitUrl from './assets/portrait.jpg';

export type Format = 'news' | 'poster' | 'record' | 'mugshot';
export type Card = {
  format: Format;
  title: string;
  strap: string;
  details: string;
  credit: string;
  totals?: string;
};

export function loadImage(url: string) {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('This image could not be opened.'));
    image.src = url;
  });
}
export const defaultArt = Promise.all([loadImage(streetUrl), loadImage(portraitUrl)]);

export function drawCard(canvas: HTMLCanvasElement, card: Card, photo: HTMLImageElement) {
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('This browser does not support image export.');
  const news = card.format === 'news';
  const ink = news ? '#faf6e9' : '#221e18';
  const muted = news ? '#cfd3c3' : '#4b4235';
  const accent = news ? '#ffad72' : '#8c3126';
  const w = canvas.width;
  ctx.fillStyle = news ? '#172525' : '#f5e8ca';
  ctx.fillRect(0, 0, w, canvas.height);

  function line(
    value: string,
    x: number,
    y: number,
    size: number,
    color = ink,
    font = 'Arial',
    weight = 700,
  ) {
    ctx.font = `${weight} ${size}px ${font}`;
    ctx.fillStyle = color;
    ctx.fillText(value, x, y);
  }
  function rule(y: number, color = muted, thickness = 2) {
    ctx.fillStyle = color;
    ctx.fillRect(64, y, w - 128, thickness);
  }
  function wrap(value: string, size: number, font: string, rows: number) {
    const split = (words: string[], width: number) => {
      const lines: string[] = [];
      let current = '';
      for (const word of words) {
        for (const part of ctx.measureText(word).width > width ? Array.from(word) : [word]) {
          const candidate = current ? current + (part === word ? ' ' : '') + part : part;
          if (ctx.measureText(candidate).width > width) {
            lines.push(current);
            current = part;
          } else current = candidate;
        }
      }
      if (current) lines.push(current);
      return lines;
    };
    let lines: string[];
    do {
      ctx.font = `${font === 'Georgia' ? 900 : 500} ${size}px ${font}`;
      lines = split(value.split(/\s+/), 950);
      if (lines.length <= rows || size <= 20) break;
      size -= 2;
    } while (true);
    return { lines, size };
  }

  line('VICE CITY', 62, 96, 67, ink, 'Georgia', 900);
  rule(123, accent, 5);
  line(
    news ? 'NEWS NETWORK  /  BREAKING NEWS' : 'CITY RECORDS  /  FICTIONAL DOSSIER',
    64,
    177,
    29,
    accent,
  );
  const y = 210,
    width = 952,
    height = card.format === 'mugshot' ? 603 : 484;
  const scale = Math.max(width / photo.width, height / photo.height);
  ctx.save();
  ctx.beginPath();
  ctx.rect(64, y, width, height);
  ctx.clip();
  ctx.drawImage(
    photo,
    64 + (width - photo.width * scale) / 2,
    y + (height - photo.height * scale) / 2,
    photo.width * scale,
    photo.height * scale,
  );
  ctx.restore();
  if (!news) {
    ctx.fillStyle = '#231d16';
    ctx.fillRect(64, y + height - 56, width, 56);
    line(
      card.format === 'mugshot'
        ? 'BOOKING PHOTO  /  FICTIONAL CHARACTER'
        : 'FICTIONAL PLAYER RECORD',
      87,
      y + height - 19,
      24,
      '#fff4dc',
    );
  }

  const start = y + height + 54;
  line(card.strap, 64, start, 27, accent);
  const title = wrap(card.title, news ? 78 : 83, 'Georgia', 2);
  let bottom = start + 13;
  for (const row of title.lines) {
    bottom += title.size * 1.02;
    line(row, 62, bottom, title.size, ink, 'Georgia', 900);
  }
  const details = wrap(card.details, 36, 'Arial', 4);
  bottom += 23;
  for (const row of details.lines) {
    bottom += details.size * 1.15;
    if (bottom > 1195) break;
    line(row, 64, bottom, details.size, muted, 'Arial', 500);
  }
  rule(1230, accent, 3);
  const credit = [card.credit, card.totals].filter(Boolean).join('  /  ');
  line(credit, 64, 1271, credit.length > 56 ? 23 : 27, ink);
  line('FICTIONAL GAMEPLAY  •  FAN-MADE PARODY', 64, 1320, 22, muted);
}
