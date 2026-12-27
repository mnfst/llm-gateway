// Lets Node run the TypeScript sources directly: `node -r ./scripts/swc-register.cjs src/main.ts`.
// Transpiles only, with the options of .swcrc; `npx tsc -p tsconfig.e2e.json` checks the types.
const { transformFileSync } = require('@swc/core');

for (const extension of ['.ts', '.tsx']) {
  require.extensions[extension] = (module, filename) => {
    const { code } = transformFileSync(filename, { sourceMaps: 'inline' });
    module._compile(code, filename);
  };
}
