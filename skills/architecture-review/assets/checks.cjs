module.exports = {
  forbidden: [
    {
      name: 'controllers-not-database',
      comment: 'A controller reaches data through a service: move the query to one, or the shared constant out of the schema file.',
      severity: 'error',
      from: { path: '^apps/[^/]+/src/controllers/' },
      to: { path: ['^apps/[^/]+/src/db/', '(^|/)drizzle-orm(/|$)'] },
    },
    {
      name: 'package-entry-only',
      comment: 'Import another package through its entry file: export what you need from there, or keep it private.',
      severity: 'error',
      from: { path: '^((?:packages|apps)/[^/]+)/' },
      to: { path: '^(?:packages|apps)/[^/]+/', pathNot: ['^$1/', '^packages/[^/]+/src/index\\.tsx?$'] },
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
      to: { couldNotResolve: true, path: '^(\\.|@acme/)', pathNot: '\\.(css|scss|less|svg|png|json)$' },
    },
  ],
  options: {
    doNotFollow: { path: 'node_modules' },
    exclude: { path: '(^|/)(dist|build|out|coverage|\\.next|\\.vite)/' },
    tsPreCompilationDeps: true,
    tsConfig: { fileName: 'tsconfig.depcruise.json' },
  },
};
