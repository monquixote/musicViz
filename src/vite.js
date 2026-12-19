export function createMusicVizViteConfig(overrides = {}) {
  const baseConfig = {
    base: process.env.VITE_BASE || './',
    server: {
      port: 5173,
      strictPort: true,
    },
    preview: {
      port: 4173,
      strictPort: true,
    },
    build: {
      outDir: 'dist',
      assetsInlineLimit: 0,
    },
  };

  return {
    ...baseConfig,
    ...overrides,
    server: { ...baseConfig.server, ...overrides.server },
    preview: { ...baseConfig.preview, ...overrides.preview },
    build: { ...baseConfig.build, ...overrides.build },
  };
}
