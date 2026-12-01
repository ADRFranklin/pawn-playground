export const embedSourceLimit = 64 * 1024;
const encoder = new TextEncoder();
const invalidUnicode = /[\uD800-\uDFFF]/u;

export function fitsEmbedSource(code) {
  return (
    code.length <= embedSourceLimit &&
    encoder.encode(code).length <= embedSourceLimit
  );
}

export function embedOptions(options) {
  const {
    code,
    filename = '',
    editable = false,
    lineNumbers = true,
    actions = 'run',
    theme = 'auto',
    showOutput = false,
  } = options;
  if (
    typeof code !== 'string' ||
    invalidUnicode.test(code) ||
    !fitsEmbedSource(code)
  ) {
    throw new TypeError(
      'Pawn source must be a UTF-8 string of at most 64 KiB.',
    );
  }
  if (
    typeof filename !== 'string' ||
    filename.length > 128 ||
    invalidUnicode.test(filename) ||
    Array.from(filename).some((character) => {
      const codePoint = character.charCodeAt(0);
      return codePoint < 32 || codePoint === 127;
    })
  ) {
    throw new TypeError(
      'Filename must be a single line of at most 128 characters.',
    );
  }
  if (
    ![editable, lineNumbers, showOutput].every(
      (value) => typeof value === 'boolean',
    )
  ) {
    throw new TypeError('Editor and output options must be boolean.');
  }
  if (!['run', 'compile', 'both'].includes(actions))
    throw new TypeError('Invalid execution actions.');
  if (!['light', 'dark', 'auto'].includes(theme))
    throw new TypeError('Invalid editor theme.');
  return { code, filename, editable, lineNumbers, actions, theme, showOutput };
}
