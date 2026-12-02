/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: 'no-circular',
      severity: 'error',
      comment: 'Disallow circular dependencies across all production modules.',
      from: {},
      to: {circular: true},
    },
    {
      name: 'core-no-upward-dependency',
      severity: 'error',
      comment: 'Core kernel must never depend on desktop host, UI, trial, local-ipc, plugins, or tools.',
      from: {path: '^core/'},
      to: {path: '^(desktop|ui|trial|local-ipc|plugins|\\.{2}/tools)/'},
    },
    {
      name: 'ui-no-node-or-core-import',
      severity: 'error',
      comment: 'Renderer UI must never directly import core, desktop, local-ipc, plugins, or Node built-ins.',
      from: {path: '^(ui|trial/ui)/'},
      to: {path: '^(core|desktop|local-ipc|plugins|node:)'},
    },
    {
      name: 'desktop-no-tools-dependency',
      severity: 'error',
      comment: 'Desktop hosts and trial runtime must never depend on ../tools; verification drivers invert control from tools/.',
      from: {path: '^(desktop|trial)/'},
      to: {path: '^\\.\\./tools/'},
    },
    {
      name: 'core-kernel-no-optional-feature-leak',
      severity: 'error',
      comment: 'Core kernel must never statically import optional feature slices or optional business modules.',
      from: {
        path: '^core/',
        pathNot: '^core/(features/|bili-|web-|reading-plan|study-draft|onebot|proactive-contact|contact-|group-simulation)',
      },
      to: {
        path: '^core/(features/|bili-|web-|reading-plan|study-draft|onebot|proactive-contact|contact-|group-simulation)',
      },
    },
  ],
  options: {
    doNotFollow: {path: ['node_modules', '^test', '^\\.\\./tools']},
    exclude: {path: ['node_modules', '^test']},
    moduleSystems: ['es6', 'cjs'],
    combinedDependencies: true,
    enhancedResolveOptions: {
      exportsFields: ['exports'],
      conditionNames: ['import', 'require', 'node', 'default'],
      extensions: ['.mjs', '.js', '.cjs', '.json'],
    },
  },
};
