import { PersistQueryClientProvider } from "@tanstack/react-query-persist-client";
import React from "react";
import ReactDOM from "react-dom/client";
import { BrowserRouter } from "react-router-dom";

import { App } from "@/App";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import "@/index.css";
import { queryClient } from "@/lib/queryClient";
import { persistOptions } from "@/lib/queryPersist";
import { captureInstallPrompt, registerServiceWorker } from "@/offline/pwa";
import { applyPreferences, readCachedPreferences } from "@/lib/theme";
import { applyDeviceFont, loadDeviceFont } from "@/lib/deviceFont";
import { followOtherTabs } from "@/store/authStore";
import { useUiStore } from "@/store/uiStore";

// Instant paint: this account's cached theme, else the legacy local light/dark choice.
applyPreferences(readCachedPreferences() ?? { mode: useUiStore.getState().theme });
applyDeviceFont(loadDeviceFont());
captureInstallPrompt();
followOtherTabs();
void registerServiceWorker().catch(() => undefined);

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <PersistQueryClientProvider client={queryClient} persistOptions={persistOptions}>
      <BrowserRouter>
        <ErrorBoundary>
          <App />
        </ErrorBoundary>
      </BrowserRouter>
    </PersistQueryClientProvider>
  </React.StrictMode>
);
