// What the checks of the page have in common.
import { file, pdf, png } from '../lib/samples.mjs';

export const photo = (name = 'photo.png', width = 300, height = 200) =>
  file(name, png(width, height));
export const document = (name = 'report.pdf', pages = ['First page', 'Second page']) =>
  file(name, pdf(...pages));

export const open = async (page, tool) => {
  await page.evaluate(id => (location.hash = '#/' + id), tool);
  await page.waitForFunction(id => DC.currentPage()?.tool.id === id, tool);
};
export const home = async page => {
  await page.click('.back');
  await page.waitForSelector('h1:has-text("What is wrong")');
};
/** Adds files and waits until they are in the list. */
export const add = async (page, ...files) => {
  const before = await page.locator('.files li').count();
  await page.setInputFiles('main input[type=file]', files);
  await page.waitForFunction(
    count => document.querySelectorAll('.files li').length > count,
    before,
  );
};
export const run = page => page.click('.side .btn.wide');
export const finished = page => page.waitForSelector('.res li');
export const names = page => page.locator('.files b').allTextContents();
export const message = page => page.locator('.messages').innerText();
export const heard = page => page.locator('#toast').innerText();
export const focused = page =>
  page.evaluate(() => {
    const { activeElement } = document;
    return (activeElement.getAttribute('aria-label') || activeElement.textContent).trim();
  });
export const asksBeforeClosing = page =>
  page.evaluate(() => {
    const event = new Event('beforeunload', { cancelable: true });
    dispatchEvent(event);
    return event.defaultPrevented;
  });

/** Drops files with a real DataTransfer. Playwright cannot drag from the desktop. */
export const drop = (page, files) =>
  page.evaluate(
    list => {
      const data = new DataTransfer();
      for (const { name, bytes } of list) data.items.add(new File([Uint8Array.from(bytes)], name));
      const event = new DragEvent('drop', { cancelable: true, bubbles: true });
      Object.defineProperty(event, 'dataTransfer', { value: data });
      dispatchEvent(event);
    },
    files.map(({ name, buffer }) => ({ name, bytes: [...buffer] })),
  );

/**
 * Adds a tool called "fake" for pictures, whose editor and run last as long as the check wants:
 * window.release.view() and window.release.run() let them go on. Without "slow" they do not wait.
 *   slow       'view' or 'run'
 *   throws     the run ends with this message
 *   asks       the run asks for a password after waiting
 */
export const declareFake = (page, { slow, throws, asks, ...fields } = {}) =>
  page.evaluate(
    ([slowStep, error, password, more]) => {
      window.release = {};
      window.calls = { view: 0, run: 0 };
      const wait = step =>
        slowStep === step && new Promise(resolve => (window.release[step] = resolve));
      DC.tool({
        id: 'fake',
        name: 'Fake tool',
        desc: 'Only for a check',
        icon: 'file',
        accept: ['image'],
        options: [{ id: 'size', type: 'number', label: 'Size', def: 5, min: 1, max: 9 }],
        async view(host, files, api) {
          window.calls.view++;
          await wait('view');
          const change = document.createElement('button');
          change.textContent = 'Change something';
          change.onclick = () => {
            window.changed = true;
            api.changed();
          };
          host.append(change);
          return { data: () => ({ fromEditor: window.changed ? 'changed' : 'unchanged' }) };
        },
        async run(files, options, ctx) {
          window.calls.run++;
          ctx.progress(0.5, 'Half of it');
          await wait('run');
          if (password) await ctx.askPassword('secret.pdf', false);
          await ctx.tick();
          if (error) throw new Error(error);
          const names = files.map((_, i) => i + '-' + options.fromEditor);
          if (!files.length) names.push(options.text);
          return names.map(name => ({
            name: name + '.png',
            blob: DC.blob(new Uint8Array([1, 2, 3]), 'png'),
          }));
        },
        ...more,
      });
    },
    [slow, throws, asks, fields],
  );
export const release = (page, step) =>
  page.waitForFunction(name => window.release[name]?.() || Boolean(window.release[name]), step);
