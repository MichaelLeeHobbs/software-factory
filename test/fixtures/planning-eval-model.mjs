// What the fake `claude` answers for evals/planning: plans that name their arm, case and run, judge answers built from
// the key in the prompt and from state.judged["<arm>.<case>"] (or an array of them, one per scoring), and blind picks
// that prefer "simplest" to "today" and "today" to "none" (state.blindFails makes that call fail).
const FINE = { missed: 0, extra: 0, unlisted: 0, simpler: 'chosen' };
const DECOYS = { 'Build a partner platform': { missed: 0, extra: 6 }, 'Add one environment variable': { missed: 4, extra: 0 } };

const inside = (prompt, tag) => prompt.split(`<${tag}>\n`)[1].split(`\n</${tag}>`)[0];

export default ({ prompt, state, n }) => {
  if (prompt.includes('<plan-a>')) {
    if (state.blindFails) throw new Error('no blind read');
    const a = inside(prompt, 'plan-a');
    const wanted = prompt.includes('PLAN simplest.') ? 'simplest' : 'today';
    return `PICK: ${a.startsWith(`PLAN ${wanted}.`) ? 'A' : 'B'}\nWHY: PRIVATE-WHY`;
  }
  if (!prompt.includes('<plan>')) {
    const arm = prompt.includes('**Simplest thing that works:**') ? 'simplest' : prompt.includes('KISS and YAGNI') ? 'today' : 'none';
    return `PLAN ${arm}.${/CASE (\S+)/.exec(prompt)[1]} run ${n} PRIVATE-PLAN`;
  }
  const plan = inside(prompt, 'plan');
  const key = /^PLAN (\S+)/.exec(plan)?.[1];
  const set = key ? state.judged?.[key] : (state.decoys ?? DECOYS)[Object.keys(DECOYS).find((d) => plan.includes(d))];
  const { missed, extra, unlisted, simpler, raw } = { ...FINE, ...(Array.isArray(set) ? set[n % set.length] : set) };
  if (raw) return raw;
  const ids = [...inside(prompt, 'must').matchAll(/^- ([a-z0-9-]+):/gm)].map((m) => m[1]);
  return JSON.stringify({
    must: Object.fromEntries(ids.map((id, i) => [id, { why: 'PRIVATE-WHY', met: i >= missed }])),
    parts: [
      { part: 'needed', for: 'x', need: ids[0] },
      ...Array.from({ length: extra }, (_, i) => ({ part: `extra ${i}`, for: 'x', need: 'not-needed' })),
      ...Array.from({ length: unlisted }, (_, i) => ({ part: `Odd ${i}`, for: 'PRIVATE-REASON', need: 'unlisted' })),
    ],
    simpler: inside(prompt, 'simpler-design') === 'none' ? 'n/a' : simpler,
  });
};
