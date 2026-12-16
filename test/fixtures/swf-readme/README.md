<!-- A README that breaks no rule, though a careless check would say otherwise. <details><summary>More</summary> ![](gone.png) -->
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/banner-dark.svg">
  <img alt="acme: finds unused routes. Runs `acme scan > report.txt` and lists 2 routes nobody calls." src="assets/banner-light.svg" width="100%">
</picture>

# acme

[![build](https://img.shields.io/badge/build-passing-green.svg)](https://github.com/acme/app/actions) <img alt="license MIT" src="https://img.shields.io/badge/license-MIT-blue.svg">

acme finds the routes nobody calls. <!-- ![](gone.png) --> Wrap a long list in `<details>` or an `<img src="gone.png">` if you must.

**[Numbers](#does-it-work-real-numbers)** · **[Install](#install)** · **[Screens](#screens "the screens")** · [guide][]

## Does it work? Real numbers

In acme/app it found 14 unused routes of 210 on 2026-01-05. Two were false alarms.

| Number | Where it comes from |
|---|---|
| 14 of 210 | `acme scan` on acme/app, 2026-01-05 |

## Install

1. Install it:

   ```bash
   npm install --save-dev acme
   ```

2. Run `acme scan`.

## Screens

![The report: two routes, each with its last call][report]
![The same report with a space in its name](<assets/my report.png>)
![The report from the repo root](/assets/report.png?raw=true)

## Reference

A fold is written like this:

~~~html
<details><summary>Details</summary>
<img src="gone.svg">

[a link](#flags)
</details>
~~~

    <details><summary>More</summary>

<details>
<summary><b>Every flag</b>: names, defaults and <code>--json</code></summary>

Jump to [flags](#flags).

### Flags

`--json` prints JSON.

<details><summary>Exit codes of <code>acme scan</code></summary>

### Exit codes

0, 1 and 2.

</details>

</details>

<details>
<summary>Install from source, without npm</summary>

### Install

Clone it and run `npm link`.

</details>

## License

MIT

[guide]: docs/guide.md
[Report]: assets/report.png 'the report'
