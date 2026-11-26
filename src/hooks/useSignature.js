import { useEffect, useState } from "react";
import { subscribeSignature } from "../services/settings";

// One shared listener for the admin's signature image (a data URL, or null), no
// matter how many pages on screen use it. It stops when the last user unmounts.
let current = null;
let unsubscribe = null;
const listeners = new Set();

function start() {
  if (unsubscribe) return;
  unsubscribe = subscribeSignature(
    (value) => {
      current = value;
      listeners.forEach((fn) => fn(value));
    },
    (err) => console.error("Could not load the signature:", err.message)
  );
}

export function useSignature() {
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
}
