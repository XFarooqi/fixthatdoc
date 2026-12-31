import { readFileSync } from 'fs';
const once = (s, a, b) => {
  if (s.split(a).length !== 2)
    throw new Error('patch target not found exactly once: ' + a.slice(0, 60));
  return s.replace(a, () => b);
};
/**
 * @neslinesli93/qpdf-wasm 0.3.1 only loads its WASM from a URL and prints to the console. Give it wasmModule/print/printErr.
 * Each run also leaves its arguments on the small stack of the module, which is destroyed after about 200 runs. A document with
 * many pictures needs more than that, so every run puts the stack back.
 */
export const patchQpdf = {
  name: 'patch-qpdf',
  setup(b) {
    b.onLoad({ filter: /qpdf-wasm[\\/]dist[\\/]qpdf\.js$/ }, a => {
      let s = readFileSync(a.path, 'utf8');
      s = once(
        s,
        'async function Fa(a){var b=Ca;',
        'async function Fa(a){if(f.wasmModule)return{instance:await WebAssembly.instantiate(f.wasmModule,a),module:f.wasmModule};var b=Ca;',
      );
      s = once(
        s,
        'oa=console.log.bind(console),r=console.error.bind(console)',
        'oa=f.print||console.log.bind(console),r=f.printErr||console.error.bind(console)',
      );
      s = once(s, 'f.callMain=sc;', 'f.callMain=a=>{var b=Z();try{return sc(a)}finally{Y(b)}};');
      return { contents: s, loader: 'js' };
    });
    b.onResolve({ filter: /^(fs|path|url|crypto|module)$/ }, a =>
      b.initialOptions.platform === 'browser' ? { path: a.path, namespace: 'empty' } : undefined,
    );
    b.onLoad({ filter: /.*/, namespace: 'empty' }, () => ({
      contents: 'module.exports={}',
      loader: 'js',
    }));
  },
};
/**
 * Three things pdf.js 6.5.438 does not tell anyone who wants the text of a page:
 * - It does not know glyph names such as "three.tnum" or "f_i.liga" and returns the raw code instead ("#" for "3").
 *   The Adobe rule: drop what follows the first dot, then look up each part.
 * - A code that the font gives no character for is returned as if it were the character. Such glyphs now carry
 *   `unmapped: true`, so that a reader can tell "5" from "code 53, meaning unknown".
 * - ActualText, the real letters of a group of glyphs. Chrome and LibreOffice write it for Urdu, Arabic, Thai and
 *   ligatures. It is now the third argument of beginMarkedContentProps.
 */
export const patchPdfjsText = {
  name: 'patch-pdfjs-text',
  setup(b) {
    b.onLoad({ filter: /pdfjs-dist[\\/]legacy[\\/]build[\\/]pdf\.worker\.min\.mjs$/ }, a => {
      let s = readFileSync(a.path, 'utf8');
      s = once(
        s,
        'let l=s[o];if(void 0!==l){n.set(+i,String.fromCharCode(l));continue}let f=0;switch(o[0]){case"G"',
        'let l=s[o];if(void 0!==l){n.set(+i,String.fromCharCode(l));continue}if(/.[._]/.test(o)){const c=o.split(".")[0].split("_").map(q=>s[q]??(/^uni[0-9A-F]{4}$/.test(q)?parseInt(q.slice(3),16):void 0));if(c.every(v=>void 0!==v)){n.set(+i,String.fromCharCode(...c));continue}}let f=0;switch(o[0]){case"G"',
      );
      s = once(
        s,
        's=new fonts_Glyph(this.fontExtraProperties,e,u,l,c,a,o,r,t,f,m);',
        's=new fonts_Glyph(this.fontExtraProperties,e,u,l,c,a,o,r,t,f,m);s.unmapped=this.toUnicode instanceof IdentityToUnicodeMap||!this.toUnicode.has(e);',
      );
      s = once(
        s,
        'e=[e[0].name,e[1]instanceof Dict?e[1].get("MCID"):null];break;',
        '{const q=e[1]instanceof Name?n.get("Properties")?.get?.(e[1].name):e[1],d=q instanceof Dict?q:null,x=d?.get("ActualText");e=[e[0].name,d?d.get("MCID"):null,"string"==typeof x?stringToPDFString(x):null]}break;',
      );
      return { loader: 'js', contents: s };
    });
  },
};
