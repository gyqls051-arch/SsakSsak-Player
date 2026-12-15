import { useEffect, useRef, useState } from 'react';

const VIDEO_EXTS = /\.(mp4|mkv|mov|avi|webm|m4v|wmv|flv|ts|mts|m2ts|mpg|mpeg|3gp|ogv)$/i;

/**
 * Window-wide file drag & drop handler. Calls `onFile` with the absolute path
 * of the dropped video file; reports an error string for unsupported files
 * or when the path can't be resolved (Electron 32+ webUtils).
 * 창(모달)이 떠 있으면 enabled=false 로 막아, 뒤에서 파일이 바뀌지 않게 한다.
 */
export function useDragDrop(
  enabled: boolean,
  onFile: (path: string) => void,
  onError: (msg: string) => void,
) {
  const [dragOver, setDragOver] = useState(false);
  const counterRef = useRef(0);
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;

  useEffect(() => {
    const onDragEnter = (e: DragEvent) => {
      e.preventDefault();
      counterRef.current++;
      if (e.dataTransfer?.types.includes('Files')) setDragOver(true);
    };
    const onDragLeave = (e: DragEvent) => {
      e.preventDefault();
      counterRef.current--;
      if (counterRef.current <= 0) {
        counterRef.current = 0;
        setDragOver(false);
      }
    };
    const onDragOver = (e: DragEvent) => {
      e.preventDefault();
      if (!enabledRef.current && e.dataTransfer) e.dataTransfer.dropEffect = 'none';
    };
    const onDrop = (e: DragEvent) => {
      e.preventDefault();
      counterRef.current = 0;
      setDragOver(false);
      if (!enabledRef.current) return;
      const file = e.dataTransfer?.files?.[0];
      if (!file) return;
      const path = window.offcut.files.pathForFile(file);
      if (!path) {
        onError('파일 경로를 가져올 수 없습니다');
        return;
      }
      if (!VIDEO_EXTS.test(path)) {
        onError('지원하지 않는 파일 형식입니다');
        return;
      }
      onFile(path);
    };
    window.addEventListener('dragenter', onDragEnter);
    window.addEventListener('dragleave', onDragLeave);
    window.addEventListener('dragover', onDragOver);
    window.addEventListener('drop', onDrop);
    return () => {
      window.removeEventListener('dragenter', onDragEnter);
      window.removeEventListener('dragleave', onDragLeave);
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('drop', onDrop);
    };
  }, [onFile, onError]);

  return dragOver && enabled;
}
