// Takes a part out of a picture. The samples are changed in their own colours and depth, so the rest of the
// picture stays exactly as it was. Only JPEG has to be packed again, which costs a little quality.
import { zlibSync } from 'fflate';
import { N, PDFArray, PDFBool, PDFNumber, PDFRawStream, PDFRef, PDFStream, nameOf } from './doc.js';
import { jpegInfo } from './jpeg-info.js';
import { packSamples, sourceOf } from './picture-samples.js';
import { decodeSamples, encodeJpeg } from './qpdf.js';
import { CannotCut } from './fonts.js';
import { clearHidden, rowLength } from './hidden-pixels.js';

/** Packings of scans that qpdf cannot open. PDFium reads them for us. */
const NEEDS_PDFIUM = /^(CCITTFaxDecode|CCF|JBIG2Decode|JPXDecode)$/;
const LEAST_QUALITY = 90;

export class PictureBlanker {
  /** decoded: samples from PDFium by picture, { [tag]: { width, height, comps, data } } */
  constructor(context, qpdf, decoded = {}) {
    this.context = context;
    this.qpdf = qpdf;
    this.decoded = decoded;
    this.wanted = new Map(); // tag -> pictures that PDFium has to read first
  }

  /**
   * Returns the reference of a copy without what is hidden by marks, or null when they hide no pixel. places: see
   * clearHidden().
   */
  blank(ref, places) {
    const picture = this.context.lookup(ref);
    const copy = picture.dict.clone(this.context);
    const samples = this.samplesOf(ref, copy, picture.contents);
    if (!samples) {
      this.wanted.set(ref.tag, ref);
      return ref; // the page is cut again when PDFium has read the picture
    }
    let hasChanged = clearHidden(samples, places);
    for (const key of ['Length', 'Metadata', 'PieceInfo', 'Alternates', 'OPI', 'LastModified'])
      copy.delete(N(key));
    for (const key of ['SMask', 'Mask']) {
      const mask = picture.dict.get(N(key));
      const isStream = mask instanceof PDFRef && this.context.lookup(mask) instanceof PDFStream;
      const newMask = isStream ? this.blank(mask, places) : null;
      if (!newMask) continue;
      copy.set(N(key), newMask);
      hasChanged = true;
    }
    return hasChanged ? this.context.register(this.pack(copy, samples)) : null;
  }

  /** The samples of a picture that stands between the instructions. PDFium cannot read it, because it has no number. */
  samplesOfInline({ dict, contents }) {
    if (/CCITTFax/.test(dict.get(N('Filter'))))
      throw new CannotCut('a small scan could not be read');
    return this.samplesOf(null, dict, contents);
  }

  /** { width, height, comps, bits, data, quality }, or null when PDFium has to read the picture first. */
  samplesOf(ref, dict, contents) {
    const number = key => dict.lookup(N(key))?.asNumber?.();
    const filters = [dict.lookup(N('Filter'))]
      .flatMap(filter => (filter instanceof PDFArray ? filter.asArray() : [filter]))
      .map(filter => nameOf(this.context.lookup(filter)));
    const last = filters[filters.length - 1];
    if (NEEDS_PDFIUM.test(last)) return this.fromPdfium(ref, dict, last);
    const isStencil = dict.lookup(N('ImageMask')) === PDFBool.True;
    const isJpeg = /^DCT/.test(last || '');
    const info = isJpeg && filters.length === 1 ? jpegInfo(contents) : null;
    const comps = isStencil ? 1 : (info?.comps ?? knownComponents(dict.lookup(N('ColorSpace'))));
    const bits = isStencil ? 1 : isJpeg ? 8 : (number('BitsPerComponent') ?? 8);
    // Files can name a wrong size. Viewers then take the one that a JPEG tells about itself.
    const width = info?.width || number('Width');
    const height = info?.height || number('Height');
    if (!this.qpdf || !width || !height) throw new CannotCut('a picture could not be read');
    const parms = dict.lookup(N('DecodeParms'));
    let data;
    try {
      const layout = {
        width,
        height,
        bpc: bits,
        comps,
        filter: dict.lookup(N('Filter'))?.toString(),
        parms: parms && !isJpeg ? sourceOf(this.context, parms) : '',
      };
      data = decodeSamples(this.qpdf, layout, contents);
    } catch {
      throw new CannotCut('a picture could not be read');
    }
    const length = rowLength(width, comps * bits) * height;
    if (isJpeg && data.length !== length) throw new CannotCut('a picture has another size');
    data = lengthened(data.subarray(0, length), length); // no viewer shows what comes after that
    return { width, height, comps, bits, data, quality: isJpeg ? (info?.quality ?? 0) : null };
  }

  /** PDFium gives finished colours, so the settings that lead to them must not be used a second time. */
  fromPdfium(ref, dict, filter) {
    const samples = this.decoded[ref.tag];
    if (!samples) return null;
    if (samples.failed || dict.get(N('SMaskInData')) || dict.lookup(N('Mask')) instanceof PDFArray)
      throw new CannotCut('a picture could not be read');
    dict.delete(N('Decode'));
    const { width, height, comps, data } = samples;
    const isStencil = dict.lookup(N('ImageMask')) === PDFBool.True;
    if (filter !== 'JPXDecode' && comps === 1)
      return {
        width,
        height,
        comps,
        bits: 1,
        data: toOneBit(samples, isStencil),
        isPlain: !isStencil,
      };
    const quality = filter === 'JPXDecode' ? 0 : null; // photos may become JPEG, drawings may not
    return { width, height, comps, bits: 8, data: data.slice(), isPlain: true, quality };
  }

  /** Puts the samples into a stream, in the smaller of the ways that lose nothing (or little, for JPEG). */
  pack(dict, { width, height, comps, bits, data, quality, isPlain }) {
    const set = (key, value) => dict.set(N(key), value);
    set('Width', PDFNumber.of(width));
    set('Height', PDFNumber.of(height));
    if (dict.lookup(N('ImageMask')) !== PDFBool.True) set('BitsPerComponent', PDFNumber.of(bits));
    if (isPlain) set('ColorSpace', N(comps === 1 ? 'DeviceGray' : 'DeviceRGB'));
    dict.delete(N('DecodeParms'));
    const hasColourKey = dict.lookup(N('Mask')) instanceof PDFArray; // needs exact values
    const wasJpeg = typeof quality === 'number' && [1, 3, 4].includes(comps) && !hasColourKey;
    const jpeg = wasJpeg
      ? this.asJpeg({ width, height, comps, data }, Math.max(quality, LEAST_QUALITY))
      : null;
    if (jpeg) {
      set('Filter', N('DCTDecode'));
      return PDFRawStream.of(dict, jpeg);
    }
    set('Filter', N('FlateDecode'));
    if (bits !== 8) return PDFRawStream.of(dict, zlibSync(data, { level: 9 }));
    const packed = packSamples(data, { width, height, count: comps }, 6);
    set('DecodeParms', this.context.obj(packed.DecodeParms));
    return PDFRawStream.of(dict, packed.data);
  }

  /** null when the samples cannot be packed as JPEG. */
  asJpeg({ width, height, comps, data }, quality) {
    try {
      return encodeJpeg(this.qpdf, data, width, height, comps, quality);
    } catch (error) {
      console.warn(error.message);
      return null;
    }
  }
}

/** How many numbers make up a colour in a space, or undefined when it is not known. */
export function componentsOf(space) {
  const part = i => (space instanceof PDFArray ? space.lookup(i) : null);
  const name = nameOf(space) || nameOf(part(0));
  if (name === 'ICCBased') return part(1)?.dict?.lookup(N('N'))?.asNumber?.();
  if (name === 'DeviceN') return part(1)?.size?.();
  return [
    [/^(DeviceGray|G|CalGray|Indexed|I|Separation)$/, 1],
    [/^(DeviceRGB|RGB|CalRGB|Lab)$/, 3],
    [/^(DeviceCMYK|CMYK)$/, 4],
  ].find(([names]) => names.test(name))?.[1];
}

function knownComponents(space) {
  const count = componentsOf(space);
  if (!count) throw new CannotCut('a picture has colours that are not known');
  return count;
}

/** The same data with zeros at the end, when the file has too little of them. */
function lengthened(data, length) {
  if (data.length >= length) return data;
  const whole = new Uint8Array(length);
  whole.set(data);
  return whole;
}

/**
 * PDFium gives scans in black and white as a byte for each pixel. In a stencil the high value means "paint", which
 * a PDF writes as 0.
 */
function toOneBit({ width, height, data }, isStencil) {
  const row = rowLength(width, 1);
  const out = new Uint8Array(row * height);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++)
      if (data[y * width + x] > 127 !== isStencil) out[y * row + (x >> 3)] |= 128 >> (x & 7);
  return out;
}
