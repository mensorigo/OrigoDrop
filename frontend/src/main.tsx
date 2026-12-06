import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@fontsource-variable/inter/index.css";
import "@/locales/i18n";
import "@/index.css";
import { App } from "@/App";
import { ErrorBoundary } from "@/components/layout/ErrorBoundary";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ErrorBoundary fallbackTitle="OrigoDrop">
      <App />
    </ErrorBoundary>
  </StrictMode>,
);
