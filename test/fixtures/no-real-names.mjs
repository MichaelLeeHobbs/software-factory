import { strict as assert } from 'node:assert';

// Two backslashes are one inside a JSON string.
export const assertNoRealNames = (text, name) => {
  assert.doesNotMatch(text, /[A-Za-z]:\\+Users\\|\/Users\/|\/home\/\w/, `${name} holds a user path`);
  assert.doesNotMatch(text, /local_[0-9a-f]{8}-/, `${name} holds a session id`);
  assert.doesNotMatch(text, /[\w.+-]+@[\w-]+\.[a-z]{2,}/i, `${name} holds an email address`);
  for (const m of text.matchAll(/github\.com\/([\w.-]+)\//g)) assert.equal(m[1], 'acme', `${name} links a real GitHub account`);
};
