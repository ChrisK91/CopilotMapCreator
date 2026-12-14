export default {
  // Relative paths so the site works under any GitHub Pages path.
  base: "./",
  // MapLibre alone is about 1 MB; that is expected.
  build: { chunkSizeWarningLimit: 1500 },
};
