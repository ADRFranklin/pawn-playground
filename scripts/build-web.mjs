import { build, context } from 'esbuild';
import sharp from 'sharp';
import { mkdir, copyFile, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
process.chdir(root);
await mkdir('web/vendor/fonts', { recursive: true });
await mkdir('web/icons', { recursive: true });
const vendors = {
  'bootstrap/dist/css/bootstrap.min.css': 'bootstrap.min.css',
  'bootstrap/dist/js/bootstrap.bundle.min.js': 'bootstrap.bundle.min.js',
  'bootstrap-icons/font/bootstrap-icons.css': 'bootstrap-icons.css',
  'bootstrap-icons/font/fonts/bootstrap-icons.woff':
    'fonts/bootstrap-icons.woff',
  'bootstrap-icons/font/fonts/bootstrap-icons.woff2':
    'fonts/bootstrap-icons.woff2',
  'jquery/dist/jquery.min.js': 'jquery.min.js',
  '@fontsource/jetbrains-mono/files/jetbrains-mono-latin-400-normal.woff2':
    'fonts/jetbrains-mono.woff2',
};
await Promise.all(
  Object.entries(vendors).map(([source, target]) =>
    copyFile(`node_modules/${source}`, `web/vendor/${target}`),
  ),
);

const favicon = await readFile('web/favicon.svg');
const iconBackground = '#1a1625';
await Promise.all(
  [192, 512].map((size) =>
    sharp(favicon)
      .resize(size, size)
      .png()
      .toFile(`web/icons/pawn-${size}.png`),
  ),
);
await sharp(favicon)
  .resize(180, 180)
  .flatten({ background: iconBackground })
  .png()
  .toFile('web/icons/pawn-180.png');

// Keep the pawn at the same scale on a full-bleed background for platform masks.
const maskableTile = await sharp(favicon)
  .resize(512, 512)
  .extract({ left: 96, top: 96, width: 320, height: 320 })
  .png()
  .toBuffer();
await sharp({
  create: { width: 512, height: 512, channels: 3, background: iconBackground },
})
  .composite([{ input: maskableTile, gravity: 'centre' }])
  .png()
  .toFile('web/icons/pawn-maskable-512.png');

const options = {
  entryPoints: ['web/js/ppg-editor.js'],
  bundle: true,
  format: 'iife',
  target: 'es2020',
  minify: true,
  legalComments: 'eof',
  outfile: 'web/js/ppg-editor.bundle.js',
};
const embedOptions = {
  ...options,
  entryPoints: ['web/js/ppg-embed.js'],
  format: 'esm',
  outfile: 'web/js/ppg-embed.bundle.js',
};
const sdkOptions = {
  ...options,
  entryPoints: ['web/js/ppg-sdk.js'],
  format: 'esm',
  outfile: 'web/js/ppg-sdk.bundle.js',
};
await Promise.all([build(options), build(embedOptions), build(sdkOptions)]);
await import('./build-pwa.mjs');
if (process.argv.includes('--watch')) {
  // Go embeds built files, so restart the server after a watched rebuild.
  const compiler = await context({
    ...options,
    plugins: [
      {
        name: 'pwa-version',
        setup(pluginBuild) {
          pluginBuild.onEnd(async (result) => {
            if (!result.errors.length)
              await import(`./build-pwa.mjs?rebuild=${Date.now()}`);
          });
        },
      },
    ],
  });
  const [embed, sdk] = await Promise.all([
    context(embedOptions),
    context(sdkOptions),
  ]);
  await Promise.all([compiler.watch(), embed.watch(), sdk.watch()]);
  console.log(
    'Watching editor sources. Restart the Go server to use rebuilt assets.',
  );
}
