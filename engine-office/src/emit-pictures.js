// The pictures of a PDF. Each one is embedded once, however often and at whatever size it is shown.
//
// A picture is { data, mime, crop }. crop: the shares that are cut off at the left, top, right and bottom. An embedded picture is as
// large as 1 x 1, and a matrix gives it its place.

const isJpeg = data => data[0] === 0xff && data[1] === 0xd8;
const isPng = data => data[0] === 0x89 && data[1] === 0x50;

/** In pixels. A PNG has to be unpacked on the page, which would stand still for minutes with more than this. The browser can do it. */
const LARGEST_PNG = 40e6;
/** Where the width of a PNG stands. The height follows. */
const PNG_WIDTH = 16;

function isHugePng(data) {
  if (!isPng(data) || data.length < PNG_WIDTH + 8) return false;
  const head = new DataView(data.buffer, data.byteOffset + PNG_WIDTH, 8);
  return head.getUint32(0) * head.getUint32(4) > LARGEST_PNG;
}

const sameBytes = (one, other) =>
  one === other || (one.length === other.length && one.every((byte, at) => byte === other[at]));

export class Pictures {
  /** toPng: turns a picture into the bytes of a PNG or a JPEG without what is cut off, with the help of the browser. */
  constructor(pdf, toPng) {
    this.pdf = pdf;
    this.toPng = toPng;
    this.known = new Map(); // by object, because the same one often comes again
    this.embedded = new Map(); // by size and crop: [{ data, image }]
    this.unreadable = 0;
  }

  /** Resolves with the embedded picture, or with null when nobody can read it. */
  async load(picture) {
    if (this.known.has(picture)) return this.known.get(picture);
    const { data, crop } = picture;
    const key = `${data.length} ${crop ?? ''}`;
    const similar = this.embedded.get(key) ?? [];
    let entry = similar.find(other => sameBytes(other.data, data));
    if (!entry) {
      entry = { data, image: await this.embed(picture) };
      this.embedded.set(key, [...similar, entry]);
    }
    this.known.set(picture, entry.image);
    return entry.image;
  }

  async embed(picture) {
    const { data, crop, mime } = picture;
    // The parts that are cut off must not stay in the file. The author may have hidden something there.
    const embedded = crop ? null : await this.embedBytes(data);
    const image = embedded ?? (await attempt(() => this.convert(picture)));
    // EMF and WMF files are reported by the reader.
    if (!image && !/emf|wmf/.test(mime)) this.unreadable++;
    return image;
  }

  /** Embeds a JPEG or a PNG as it is. Resolves with null for anything else, for damaged or huge files, and for rare kinds of both. */
  embedBytes(data) {
    return attempt(async () => {
      if (isHugePng(data)) return null;
      let image = null;
      if (isJpeg(data)) image = await this.pdf.embedJpg(data);
      if (isPng(data)) image = await this.pdf.embedPng(data);
      await image?.embed();
      return image;
    });
  }

  async convert(picture) {
    const data = await this.toPng?.(picture);
    return data ? await this.embedBytes(data) : null;
  }
}

/**
 * Resolves with null when a picture cannot be read. It is left out then, with a note, because the rest of the document is still worth
 * having. What the app itself has to say goes to the user, and Stop ends everything.
 */
async function attempt(task) {
  try {
    return await task();
  } catch (error) {
    if (/^(UserError|Cancelled)$/.test(error.name)) throw error;
    return null;
  }
}
