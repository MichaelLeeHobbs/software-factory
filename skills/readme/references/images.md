# README images

How to fill in the templates in `assets/`, and what keeps an SVG readable on every page that shows it.

## Fill in a template

1. Copy both files of the pair. Edit the light one first.
2. Replace every `acme` and every `00`. Take out the parts you don't need: a comment above each says when to drop it. Close the gap it leaves by moving the rest.
3. Change the accent colour in `<style>` if the project has one, in both files. Keep text at a contrast of 4.5 to 1 or better against what is behind it.
4. Copy everything below the "same in both" comment from the light file to the dark one. Only `<style>` differs.
5. Delete the template comments, and search both files for leftover `acme` and `00`.

**Show only real output.** Run the command and copy its lines. You may leave lines out, with a `…` where you cut, and replace private paths and names with neutral ones. A command that is too long may wrap at an argument, with a trailing `\`, and a long output line at a space; the rest goes on the next line, 20 lower. Reword nothing else. For a library, show a call and the value it returned.

**Leave room for wider fonts.** Each reader gets their own system's font, and some are a fifth wider than yours. Each template comment gives the most characters a line can hold in a wide font. If a text is longer, cut words before you shrink the font.

**A name over 10 characters** needs the logo's space. Drop the logo, move the name to `x="40"`, and set it at 52, which holds 12 characters, or at 40, which holds 16. Count each m and w as two, for the 10 as well. For anything longer, set the `text` rule in a scratch copy to Verdana, a wide font, and look at it:

```
"<path to Chrome or Edge>" --headless=new --window-size=1000,440 --screenshot=C:/scratch/name.png C:/scratch/name.svg
```

On Windows write both paths as `C:/`. Given a `/c/` path, the browser writes no file and still exits 0.

**Escape** `&`, `<` and `>` as `&amp;`, `&lt;` and `&gt;` in the text.

## Serve the pair

```html
<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/banner-dark.svg">
  <img alt="acme: finds the API routes nobody calls. In acme/app, ..." src="docs/assets/banner-light.svg" width="100%">
</picture>
</p>
```

Keep the `<p>`: GitHub gives a bare `<picture>` no bottom margin, so the next paragraph would touch the image.

**The alt text says everything the picture says**: the name, the claim, every number with its scope, and what the example output shows. It can be several sentences. Someone who never sees the image should miss nothing.

## Rules for every SVG

- It paints its own background, edge to edge, so it reads on any page colour.
- It uses system font stacks only. A README image can't load a web font.
- It carries no script, `<foreignObject>`, event handler, or link to another file. GitHub shows it as a static image, so none of that works.
- It has `role="img"`, a `<title>`, and a `viewBox`, so it scales.
- The smallest text is 13 pixels at a width of 1000. On a phone the image shrinks to about a third, so anything that matters is also in the README's text.

## On npm

Checked on live npmjs.com package pages on 2026-12-16:

- npm ignores the `<source>` lines, so it always shows the `<img src>` file, the light one, in both themes. npm has a dark theme, so that file must also read well on a dark page. The templates do, because they paint their own background.
- Relative image paths are fine. npm rewrites the `src` to the file on GitHub. It leaves `srcset` as written, which does no harm because it is never used.

Not tested: the rewrite probably needs the `repository` field in `package.json`, and the image probably shows only once it is on the default branch. After the next publish, open the package page and look.
