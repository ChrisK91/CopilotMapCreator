export default {
  // Relative paths so the site works under any GitHub Pages path.
  base: "./",
  build: {
    // MapLibre alone is about 1 MB; that is expected.
    chunkSizeWarningLimit: 1500,
    // The app, and the design toolkit (design.html): every token and control, light and dark.
    rollupOptions: { input: { main: "index.html", design: "design.html" } },
  },
};
