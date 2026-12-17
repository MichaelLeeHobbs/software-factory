const { join } = require('node:path');

const INTERNAL = '^(\\.|@acme/)';
const PACKAGE = '^((?:packages|apps)/[^/]+)/';
const BUILD = '(^|/)(dist|build|out|coverage|\\.next|\\.vite)/';
const ASSET = '\\.(css|scss|less|svg|png|json)$';

module.exports = {
  forbidden: [
    {
      name: 'unresolved-internal',
      comment: "The map is missing this edge: add the package or alias to tsconfig.map.json. Findings don't count until this rule is silent.",
      severity: 'error',
      from: {},
      to: { couldNotResolve: true, path: INTERNAL, pathNot: ASSET },
    },
    {
      name: 'resolved-to-build',
      comment: "The map points at another package's build output, not its source: add the package to tsconfig.map.json. Findings don't count until this rule is silent.",
      severity: 'error',
      from: { path: PACKAGE },
      to: { path: BUILD, pathNot: ['^$1/', '(^|/)node_modules/'] },
    },
    {
      name: 'cycle',
      comment: 'A cycle that exists at run time; type-only imports are left out.',
      severity: 'error',
      from: {},
      to: { circular: true, viaOnly: { dependencyTypesNot: ['type-only'] } },
    },
  ],
  options: {
    doNotFollow: { path: ['(^|/)node_modules/', BUILD] },
    tsPreCompilationDeps: true,
    tsConfig: { fileName: join(__dirname, 'tsconfig.map.json') },
    enhancedResolveOptions: {
      exportsFields: ['exports'],
      conditionNames: ['import', 'require', 'node', 'default', 'types'],
    },
  },
};
