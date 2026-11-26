import { useEffect, useMemo, useState } from "react";
import { subscribeTemplates } from "../services/templates";
import { STANDARD_TEMPLATE, resolveTemplate } from "../templates/standard";

// Live list of print layouts: the built-in Standard one plus any the admin
// has designed.
export function useTemplates() {
  const [custom, setCustom] = useState([]);

  useEffect(
    () =>
      subscribeTemplates(
        (list) => setCustom(list.filter((t) => t.pages && t.name)),
        (err) => console.error("Could not load layouts:", err.message)
      ),
    []
  );

  return useMemo(() => {
    const sorted = [...custom].sort((a, b) => a.name.localeCompare(b.name));
    return {
      custom: sorted,
      templates: [STANDARD_TEMPLATE, ...sorted],
      // Unknown / deleted ids fall back to the standard layout.
      get: (id) => resolveTemplate(sorted.find((t) => t.id === id)),
    };
  }, [custom]);
}
