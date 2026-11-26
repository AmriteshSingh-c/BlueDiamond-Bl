import { useEffect, useState } from "react";

// One shared Firestore listener per stored picture (a data URL, or null), no matter how many
// pages on screen use it. The listener stops when the last user unmounts.
export function sharedImageHook(subscribe, what) {
  let current = null;
  let unsubscribe = null;
  const listeners = new Set();

  const start = () => {
    if (unsubscribe) return;
    unsubscribe = subscribe(
      (value) => {
        current = value;
        listeners.forEach((fn) => fn(value));
      },
      (err) => console.error(`Could not load the ${what}:`, err.message)
    );
  };

  return function useSharedImage() {
    const [src, setSrc] = useState(current);
    useEffect(() => {
      listeners.add(setSrc);
      start();
      setSrc(current);
      return () => {
        listeners.delete(setSrc);
        if (listeners.size === 0 && unsubscribe) {
          unsubscribe();
          unsubscribe = null;
          current = null;
        }
      };
    }, []);
    return src;
  };
}
