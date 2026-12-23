// What the fake `claude` answers for evals/section-arms.mjs: a reply that names its arm by a private mark, and judge
// answers that miss the first state.lost[<arm or decoy>] lines of the key (or an array of them, one per scoring).
const MARKS = { 'MARK-S': 'shipped', 'MARK-X': 'removed', 'MARK-N': 'rewrite' };
const DECOYS = { 'DECOY-KEEPS': 0, 'DECOY-LOSES': 2 };

export default ({ prompt, state, n }) => {
  if (prompt.startsWith('WRITE')) return `${prompt.includes('TESTED-RULE') ? 'MARK-S' : prompt.includes('NEW-RULE') ? 'MARK-N' : 'MARK-X'} for ${/SITUATION (\S+)/.exec(prompt)[1]}, reply ${n}`;
  const mark = Object.keys({ ...MARKS, ...DECOYS }).find((m) => prompt.includes(m));
  const key = MARKS[mark] ?? mark;
  const set = state.lost?.[key] ?? DECOYS[key] ?? 0;
  const lost = Array.isArray(set) ? set[n % set.length] : set;
  return JSON.stringify({ must: { one: { why: 'x', met: lost < 1 }, two: { why: 'x', met: lost < 2 } } });
};
