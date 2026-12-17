// Stands in for Chrome on the DevTools pipe. Each "screenshot" holds the theme and whether the folds were open.
import { createReadStream, writeSync } from 'node:fs';

let theme;
let folds;
const document = { querySelectorAll: (selector) => (selector.endsWith(' details') ? folds : []) };

function evaluate(expression) {
  if (expression.includes('readyState')) return { ready: true };
  if (expression.includes('naturalWidth')) return [];
  if (expression.includes(' details')) return new Function('document', `return ${expression}`)(document);
  return folds.some((f) => f.open) ? 30_000 : 1500;
}

const answer = {
  'Target.createTarget': () => ({ targetId: 't' }),
  'Target.attachToTarget': () => ({ sessionId: 's' }),
  'Emulation.setEmulatedMedia': ({ features }) => {
    theme = features[0].value;
  },
  'Page.navigate': ({ url }) => {
    folds = url.endsWith('/folds') ? [{ open: false }, { open: false }] : [];
  },
  'Runtime.evaluate': ({ expression }) => ({ result: { value: evaluate(expression) } }),
  'Page.captureScreenshot': () => ({ data: Buffer.from(`${theme} ${folds.filter((f) => f.open).length} open`).toString('base64') }),
};

let text = '';
createReadStream('', { fd: 3, encoding: 'utf8' }).on('data', (chunk) => {
  const messages = (text + chunk).split('\0');
  text = messages.pop();
  for (const { id, method, params } of messages.map((m) => JSON.parse(m))) {
    const result = answer[method]?.(params) ?? {};
    writeSync(4, `${JSON.stringify({ id, result })}\0`);
    if (method === 'Browser.close') process.exit(0);
  }
});
