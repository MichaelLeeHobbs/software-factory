const INTERNAL = '^(\\.|@acme/)';
const PACKAGE = '^((?:packages|apps)/[^/]+)/';
const BUILD = '(^|/)(dist|build|out|coverage|\\.next|\\.vite)/';
const ASSET = '\\.(css|scss|less|svg|png|json)$';

module.exports = {
  forbidden: [
    {
      name: 'controllers-not-database',
      comment: 'A controller reaches data through a service: move the query to one, or the shared constant out of the schema file.',
      severity: 'error',
      from: { path: '^apps/[^/]+/src/controllers/' },
      to: { path: ['^apps/[^/]+/src/db(/|\\.)', '(^|/)drizzle-orm(/|$)'] },
    },
    {
      name: 'package-entry-only',
      comment: 'Import another package through its entry file: export what you need from there, or keep it private.',
      severity: 'error',
      from: { path: PACKAGE },
      to: { path: PACKAGE, pathNot: ['^$1/', '^packages/[^/]+/src/index\\.tsx?$'] },
    },
    {
      name: 'cycle',
      comment: 'Break the cycle by moving what both files need into a third.',
      severity: 'error',
      from: {},
      to: { circular: true, viaOnly: { dependencyTypesNot: ['type-only'] } },
    },
    {
      name: 'unresolved-internal',
      comment: 'No rule above can see this import: add the package or alias to tsconfig.depcruise.json.',
      severity: 'error',
      from: {},
      to: { couldNotResolve: true, path: INTERNAL, pathNot: ASSET },
    },
    {
      name: 'resolved-to-build',
      comment: "The rules above see another package's build output, not its source: add the package to tsconfig.depcruise.json.",
      severity: 'error',
      from: { path: PACKAGE },
      to: { path: BUILD, pathNot: ['^$1/', '(^|/)node_modules/'] },
    },
  ],
  options: {
    doNotFollow: { path: ['(^|/)node_modules/', BUILD] },
    tsPreCompilationDeps: true,
    tsConfig: { fileName: 'tsconfig.depcruise.json' },
  },
};
