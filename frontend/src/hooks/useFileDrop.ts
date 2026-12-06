import { useEffect, useRef, useState, type DragEvent } from "react";

export function useFileDrop(
  enabled: boolean,
  onDropFiles: (files: FileList) => Promise<void>,
) {
  const [dragging, setDragging] = useState(false);
  const depthRef = useRef(0);

  useEffect(() => {
    if (!enabled) {
      depthRef.current = 0;
      setDragging(false);
    }
  }, [enabled]);

  const onDragEnter = (e: DragEvent<HTMLElement>) => {
    e.preventDefault();
    if (!enabled) return;
    depthRef.current += 1;
    setDragging(true);
  };

  const onDragOver = (e: DragEvent<HTMLElement>) => {
    e.preventDefault();
    if (enabled && !dragging) {
      setDragging(true);
    }
  };

  const onDragLeave = (e: DragEvent<HTMLElement>) => {
    e.preventDefault();
    if (!enabled) return;
    depthRef.current = Math.max(0, depthRef.current - 1);
    if (depthRef.current === 0) {
      setDragging(false);
    }
  };

  const onDrop = async (e: DragEvent<HTMLElement>) => {
    e.preventDefault();
    depthRef.current = 0;
    setDragging(false);
    if (!enabled || e.dataTransfer.files.length === 0) return;
    await onDropFiles(e.dataTransfer.files);
  };

  return {
    dragging,
    dropHandlers: {
      onDragEnter,
      onDragOver,
      onDragLeave,
      onDrop,
    },
  };
}
