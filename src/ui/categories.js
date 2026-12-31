'use strict';
// The start page: which tools there are, in the order people see them, and what they fix. A new tool has
// to be added to the categories.
const DC = window.DC;

const categories = {
  'Organise PDF': `merge-pdf split-pdf extract-pages remove-pages organize-pdf rotate-pdf crop-pdf
    pages-per-sheet resize-pages`,
  'Edit and secure PDF': `edit-pdf sign-pdf fill-form watermark-pdf page-numbers redact-pdf
    protect-pdf unlock-pdf grayscale-pdf pdf-metadata compare-pdf repair-pdf`,
  Compress: 'compress-pdf compress-image target-image',
  'Convert to PDF': `image-to-pdf word-to-pdf excel-to-pdf powerpoint-to-pdf html-to-pdf
    text-to-pdf`,
  'Convert from PDF': `pdf-to-word pdf-to-excel pdf-to-powerpoint pdf-to-image pdf-to-text ocr-pdf
    extract-images`,
  'Documents and data': 'excel-to-csv csv-to-excel word-to-text text-to-word',
  'Edit images': `resize-image crop-image rotate-image watermark-image photo-editor blur-image
    remove-background upscale-image meme-maker collage strip-metadata`,
  'Convert images': 'convert-image image-to-text gif-maker split-gif',
  'ID cards and photos': 'id-card-merge passport-photo photo-sheet signature-cleaner',
};

// What can be wrong with a file. Not every tool fixes something, and some fix more than one thing.
const problems = {
  'Too big': 'compress-pdf compress-image target-image resize-image',
  'Wrong format': `pdf-to-word word-to-pdf image-to-pdf pdf-to-image convert-image pdf-to-excel
    excel-to-pdf powerpoint-to-pdf pdf-to-powerpoint html-to-pdf text-to-pdf pdf-to-text
    excel-to-csv csv-to-excel word-to-text text-to-word`,
  'In separate pieces': 'merge-pdf image-to-pdf id-card-merge collage',
  'Pages in a mess': 'organize-pdf remove-pages extract-pages split-pdf resize-pages page-numbers',
  'Sideways or badly cut': 'rotate-pdf crop-pdf rotate-image crop-image',
  'Not filled in or signed': 'fill-form sign-pdf signature-cleaner',
  'Has a mistake': 'edit-pdf compare-pdf',
  'Shows private details': 'redact-pdf blur-image strip-metadata pdf-metadata',
  'Not protected': 'protect-pdf watermark-pdf watermark-image',
  'Locked or damaged': 'unlock-pdf repair-pdf',
  'Text cannot be copied': 'ocr-pdf image-to-text',
  'Photo is not good enough': `photo-editor passport-photo photo-sheet target-image
    remove-background upscale-image`,
};

/** [{ title, tools }] */
const withTools = groups =>
  Object.entries(groups).map(([title, ids]) => ({
    title,
    tools: ids.split(/\s+/).map(id => {
      if (!DC.tools.has(id)) throw new Error('There is no tool called ' + id);
      return DC.tools.get(id);
    }),
  }));

DC.categories = withTools(categories);
DC.problems = withTools(problems);

const listed = DC.categories.flatMap(({ tools }) => tools);
for (const tool of DC.tools.values())
  if (!listed.includes(tool)) throw new Error('src/ui/categories.js does not list ' + tool.id);
