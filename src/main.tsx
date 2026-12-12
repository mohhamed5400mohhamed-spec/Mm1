// Global polyfill for OffscreenCanvas getBoundingClientRect to protect against library errors
if (typeof OffscreenCanvas !== 'undefined') {
  const proto = OffscreenCanvas.prototype as unknown as {
    width?: number;
    height?: number;
    getBoundingClientRect?: () => Record<string, unknown>;
  };
  if (!proto.getBoundingClientRect) {
    proto.getBoundingClientRect = function () {
      const w = this.width || 300;
      const h = this.height || 150;
      return {
        top: 0,
        left: 0,
        right: w,
        bottom: h,
        width: w,
        height: h,
        x: 0,
        y: 0,
        toJSON: () => ({})
      };
    };
  }
}

import {StrictMode} from 'react';
import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import { RootErrorBoundary } from './components/RootErrorBoundary';
import './index.css';
import { hydrateDeltaCacheFromIndexedDb } from './utils/clientDeltaCache';

hydrateDeltaCacheFromIndexedDb(75).finally(() => {
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <RootErrorBoundary appName="شات حسان برو">
        <App />
      </RootErrorBoundary>
    </StrictMode>,
  );
});

