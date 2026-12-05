import { useCallback, useMemo, useState } from "react";
import { formatSecretInput, inspectSecretInput } from "@/crypto/crockford";

export function useSecretInput() {
  const [value, setValue] = useState("");
  const inspect = useMemo(() => inspectSecretInput(value), [value]);

  const onChange = useCallback((raw: string) => {
    setValue((prev) => formatSecretInput(raw, prev));
  }, []);

  const clear = useCallback(() => {
    setValue("");
  }, []);

  return {
    value,
    inspect,
    isValid: inspect.status === "valid",
    onChange,
    clear,
  };
}
