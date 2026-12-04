import { Component, type ErrorInfo, type ReactNode } from "react";
import { logger } from "@/logger/logger";

interface Props {
  children: ReactNode;
  fallbackTitle: string;
}

interface State {
  hasError: boolean;
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false };

  static getDerivedStateFromError(): State {
    return { hasError: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    logger.error("react error boundary", {
      message: error.message,
      componentStack: info.componentStack,
    });
  }

  render(): ReactNode {
    if (this.state.hasError) {
      return (
        <div className="flex min-h-screen items-center justify-center p-6 text-center">
          <div className="max-w-md rounded-lg border bg-card p-6 shadow-sm">
            <p className="text-sm font-medium text-destructive">{this.props.fallbackTitle}</p>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
