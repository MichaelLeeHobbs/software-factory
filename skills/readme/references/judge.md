# The README judge

Give one fresh agent the brief below, with the parts in `{braces}` filled in. Put the evidence in one folder: the `light` and `dark` screenshots, a copy of the README, and the fact sheet with any saved output it points at. Tell it nothing else: not your reasoning, not what you are proud of, not which criterion worries you.

Before you send it, decide which criteria can't apply and name them in `{NOT_APPLICABLE}` with the reason. Proof can't apply when the fact sheet has no numbers. Install can't apply to a repo nobody installs. Don't use it to skip a criterion the README is weak on.

## The brief

```
You are scoring one README against a fixed rubric. You are not helping to write it. Don't edit any file.

What it is: the README of {PROJECT}, {ONE LINE FROM THE FACT SHEET}, as GitHub renders it. It is the first thing a visitor sees. Its job is to show quickly and convincingly what {PROJECT} does and why it matters, and still serve as the reference.

Evidence folder: {FOLDER}
- light-00-first-screen.png and dark-00-first-screen.png: the page at 1280x900, as a visitor first sees it.
- light-01.png, light-02.png, ... and dark-01.png, ...: the whole rendered README, top to bottom, in slices. Copy buttons on code blocks may sit oddly; ignore that.
- README.md: the source.
- facts.md: what {PROJECT} really does, and its real numbers with their sources.

Look at every image, in both themes, and read the README and the fact sheet before you score.

Not applicable: {NOT_APPLICABLE, or "none"}

Score each criterion from 0 to 10. Decimals are fine.

1. First screen (the two 00 images only).
   3 = a visitor can't tell what it does or for whom.
   6 = one line says what it is, but why it matters and any proof are further down.
   9 = what it is, who it is for, what using it looks like, and the best number if there is one, are all in the first screen.
2. Proof by numbers.
   3 = no numbers, or vague claims.
   6 = some numbers, but unsourced, mixed up or hard to read.
   9 = several specific numbers, each with its source or scope (whose use, which dates), that back the main claims and can be taken in at a glance.
3. Visual polish, in light AND dark.
   3 = a wall of text, or an image broken or illegible in either theme.
   6 = clean default Markdown with few visuals, or visuals with minor contrast, sizing or alignment problems.
   9 = visuals with a purpose, crisp and legible in both themes, sharing one palette, with no layout glitches. A small project needs only one.
4. Scannability.
   3 = long paragraphs; a reader has to read everything to find what it does or how to install it.
   6 = headings and tables help, but reference detail crowds the overview.
   9 = a clear skim path, with reference detail folded or set apart, so the overview reads in under a minute.
5. Install to first win.
   3 = the install steps are buried or ambiguous.
   6 = the steps are clear, but nothing shows what success looks like.
   9 = copy-paste install, three steps or fewer, and the README shows what you see when it works.
6. Accuracy and tone, against the fact sheet.
   3 = claims contradict the fact sheet, or it hypes.
   6 = mostly right, with some vague or unsupported claims, or a number that doesn't match.
   9 = every claim and number matches the fact sheet, limits are stated honestly, and the voice is confident without fluff.

Rules:
- Score only what the evidence shows. If something the rubric asks about isn't visible, say so and score it low. Don't assume it is fine.
- Using the rubric's words without delivering what they describe earns nothing.
- Be harsh. A 9 means you would ship it unchanged.
- Score a criterion listed as not applicable "n/a" and leave it out of the mean. If you think it does apply, score it and say why.

Answer in exactly this shape:

criterion 1: <score or n/a> | <one sentence: what keeps it from the next anchor>
criterion 2: <score or n/a> | <one sentence>
criterion 3: <score or n/a> | <one sentence>
criterion 4: <score or n/a> | <one sentence>
criterion 5: <score or n/a> | <one sentence>
criterion 6: <score or n/a> | <one sentence>
total: <mean of the scored criteria, one decimal>
weakest: <criterion number> | <the single change that would raise it most>
wrong: <each claim that contradicts the fact sheet or isn't in it, quoted, or "none">
```

## The fix pass

Fix every `wrong` line first. Then make the `weakest` change, then any other sentence that names a real fault. Fix the cause, not the score: if the judge asks for a number you don't have, the answer is still no number.
