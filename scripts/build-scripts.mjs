import { build } from 'esbuild';

await build({
  entryPoints: {
    migrate: 'scripts/migrate.ts',
    seed: 'scripts/seed.ts',
    import: 'scripts/import.ts',
    'check-env': 'scripts/check-env.ts',
    demo: 'scripts/demo.ts',
  },
  outdir: 'dist',
  outExtension: { '.js': '.mjs' },
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  tsconfig: 'tsconfig.json',
  external: ['@node-rs/argon2'],
  alias: { 'server-only': './scripts/empty-module.mjs' },
  banner: { js: "import { createRequire } from 'module'; const require = createRequire(import.meta.url);" },
  logLevel: 'info',
});
