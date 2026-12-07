// Answers a judge prompt the way the judge brief asks, from rules in the fake's state (state.judge):
//   verdicts:   { "<member name>" or "<anchor name>><member name>": verdict }, SAME when no rule names the member
//   sonnet:     the same shape, read first when the call asks for sonnet
//   notes:      { "<member name>": note }
//   pick:       member names to take as the anchor when a group asks for a pick (else the first id in byte order)
//   flipSecond: member names whose verdict the second call with an identical prompt turns around
//   skip:       member names that get no verdict line
const name = (id) => id.split(':').at(-1);

export default function reply({ prompt, args, state, n }) {
  const rules = state.judge ?? {};
  const model = args[args.indexOf('--model') + 1];
  const out = [];
  for (const section of prompt.split('\n## Group ').slice(1)) {
    const [label, anchorLine] = section.split('\n');
    const ids = section.split('\n').filter((l) => l.startsWith('### ')).map((l) => l.slice(4));
    let anchor = anchorLine.slice('Anchor: '.length);
    if (anchor === 'pick one') anchor = ids.find((id) => (rules.pick ?? []).includes(name(id))) ?? [...ids].sort()[0];
    const rule = (table, m) => table?.[`${name(anchor)}>${name(m)}`] ?? table?.[name(m)];
    for (const m of ids.filter((id) => id !== anchor && !(rules.skip ?? []).includes(name(id)))) {
      let verdict = (model === 'sonnet' ? rule(rules.sonnet, m) : undefined) ?? rule(rules.verdicts, m) ?? 'SAME';
      if (n >= 1 && (rules.flipSecond ?? []).includes(name(m))) verdict = verdict === 'SAME' ? 'DIFFERENT' : 'SAME';
      out.push(JSON.stringify({ group: label, member: m, anchor, verdict, lines: [1], note: rules.notes?.[name(m)] ?? '' }));
    }
    out.push(JSON.stringify({ group: label, table: { empty: Object.fromEntries(ids.map((id) => [id, 'returns ""'])) } }));
  }
  return out.join('\n');
}
