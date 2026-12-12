import fs from 'fs';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import {defineConfig} from 'vite';

export default defineConfig(() => {
  const isHmrDisabled = process.env.DISABLE_HMR === 'true';

  return {
    plugins: [
      react(),
      tailwindcss(),
      {
        name: 'strip-aistudio-workspace-assets',
        closeBundle() {
          const copiedDir = path.resolve(import.meta.dirname, 'dist', 'assets', 'aistudio');
          if (fs.existsSync(copiedDir)) {
            fs.rmSync(copiedDir, { recursive: true, force: true });
          }
        },
      },
    ],
    resolve: {
      alias: {
        '@': path.resolve(import.meta.dirname, '.'),
      },
      dedupe: [
        'react',
        'react-dom',
        'react/jsx-runtime',
        'react/jsx-dev-runtime',
        'scheduler',
      ],
    },
    optimizeDeps: {
      entries: ['index.html', 'admin.html', 'src/**/*.{ts,tsx}'],
      include: [
        'react',
        'react-dom',
        'react-dom/client',
        'react/jsx-runtime',
        'react/jsx-dev-runtime',
        '@tanstack/react-virtual',
        'lucide-react',
        'socket.io-client',
        'canvas-confetti',
      ],
    },
    server: {
      host: '0.0.0.0',
      port: 3000,
      strictPort: true,
      // HMR options configured cleanly to prevent developer websocket connection errors during preview
      hmr: isHmrDisabled
        ? false
        : {
            clientPort: process.env.APP_URL?.startsWith('https') ? 443 : undefined,
            protocol: process.env.APP_URL?.startsWith('https') ? 'wss' : 'ws',
          },
      watch: isHmrDisabled ? null : {},
    },
    build: {
      chunkSizeWarningLimit: 500,
      rolldownOptions: {
        input: {
          main: path.resolve(import.meta.dirname, 'index.html'),
          admin: path.resolve(import.meta.dirname, 'admin.html'),
        },
        output: {
          codeSplitting: {
            groups: [
              {
                name: 'vendor-react',
                test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/,
                priority: 40,
              },
              {
                name: 'vendor-livekit-proto',
                test: /node_modules[\\/](@livekit[\\/]protocol|@bufbuild[\\/]protobuf)[\\/]/,
                priority: 38,
              },
              {
                name: 'vendor-livekit',
                test: /node_modules[\\/](livekit-client|@livekit[\\/]mutex|sdp-transform|machina)[\\/]/,
                priority: 36,
              },
              {
                name: 'vendor-socket',
                test: /node_modules[\\/](socket\.io-client|engine\.io-client)[\\/]/,
                priority: 35,
              },
              {
                name: 'vendor-icons',
                test: /node_modules[\\/]lucide-react[\\/]/,
                priority: 30,
              },
              {
                name: 'vendor-ui',
                test: /node_modules[\\/](@tanstack|canvas-confetti)[\\/]/,
                priority: 25,
              },
              {
                name: 'app-themes',
                test: /src[\\/]constants[\\/](themeStyles|membershipDesigns)\.ts/,
                priority: 20,
              },
              {
                name: 'app-audio',
                test: /src[\\/]utils[\\/](audioMesh|liveBroadcastMedia|soundEffects|mediaSessionManager)\.(ts|tsx)/,
                priority: 18,
              },
              {
                name: 'app-socket-events',
                test: /src[\\/]services[\\/]/,
                priority: 17,
              },
              {
                name: 'app-hooks',
                test: /src[\\/]hooks[\\/]/,
                priority: 16,
              },
              {
                name: 'app-chat-ui',
                test: /src[\\/]components[\\/](PrivateMessageRow|PmChatComposer|WallVideoPreview|AvatarWithFrame)\.(ts|tsx)/,
                priority: 15,
              },
              {
                name: 'app-utils',
                test: /src[\\/]utils[\\/]/,
                priority: 10,
              },
            ],
          },
        },
      },
    },
  };
});
