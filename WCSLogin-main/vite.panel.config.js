import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from 'tailwindcss';
import autoprefixer from 'autoprefixer';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const outDir = path.resolve(__dirname, '../src/WinCadSolution.App/wwwroot/auth');

export default defineConfig({
  root: __dirname,
  base: './',
  css: {
    postcss: {
      plugins: [
        tailwindcss({
          content: [
            path.join(__dirname, 'panel.html'),
            path.join(__dirname, 'src/PanelOnlyApp.jsx'),
            path.join(__dirname, 'src/panel-main.jsx'),
          ],
          theme: { extend: {} },
          plugins: [],
        }),
        autoprefixer(),
      ],
    },
  },
  plugins: [
    react(),
    {
      name: 'inject-supabase-config-and-rename',
      transformIndexHtml(html) {
        return html.replace(
          '</title>',
          '</title>\n    <script src="../supabase-config.js" onerror="this.remove()"></script>'
        );
      },
      closeBundle() {
        const srcHtml = path.join(outDir, 'panel.html');
        const dstHtml = path.join(outDir, 'index.html');
        if (fs.existsSync(srcHtml)) {
          if (fs.existsSync(dstHtml)) fs.unlinkSync(dstHtml);
          fs.renameSync(srcHtml, dstHtml);
        }
      },
    },
  ],
  build: {
    outDir,
    emptyOutDir: true,
    rollupOptions: {
      input: path.resolve(__dirname, 'panel.html'),
    },
  },
});
