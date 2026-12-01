'use strict';

self.createWorkerOutput = function () {
  const bytes = new Uint8Array(256 * 1024);
  const decoder = new TextDecoder();
  let length = 0;
  let truncated = false;
  return {
    write(byte) {
      if (byte === null) return;
      if (length < bytes.length) bytes[length++] = byte;
      else truncated = true;
    },
    text() {
      const text = decoder.decode(bytes.subarray(0, length), {
        stream: truncated,
      });
      if (truncated) decoder.decode();
      return text;
    },
    get truncated() {
      return truncated;
    },
    reset() {
      length = 0;
      truncated = false;
    },
  };
};
