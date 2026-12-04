import { Toaster } from "sonner";

export interface ToastHostProps {
  darkMode: boolean;
}

export function ToastHost({ darkMode }: ToastHostProps) {
  return (
    <Toaster
      position="top-right"
      offset={20}
      gap={10}
      theme={darkMode ? "dark" : "light"}
      toastOptions={{
        classNames: {
          toast:
            "min-h-[62px] w-full sm:w-[360px] rounded-2xl border-0 bg-white/85 px-4 py-3.5 text-foreground shadow-[0_16px_40px_-12px_rgba(0,0,0,0.16)] backdrop-blur-2xl transition-all duration-300 dark:bg-[#16202C]/90 dark:shadow-[0_20px_45px_-12px_rgba(0,0,0,0.7)]",
          title: "text-[13px] font-semibold tracking-tight",
          description: "text-xs text-muted-foreground",
        },
      }}
    />
  );
}
