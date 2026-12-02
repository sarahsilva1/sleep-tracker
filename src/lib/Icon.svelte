<script lang="ts" module>
  // One hand-drawn set, all on a 24px grid with the same stroke.
  const PATHS = {
    moon: `<path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z"/>`,
    bottle: `<path d="M10.5 6V4.5a1.5 1.5 0 0 1 3 0V6"/><path d="M8.5 6h7l1 3v10a2 2 0 0 1-2 2h-5a2 2 0 0 1-2-2V9z"/><path d="M7.5 13h3.5M7.5 16.5h2.5"/>`,
    diaper: `<path d="M3 6h18v4c0 5-4 9-9 9s-9-4-9-9z"/><path d="M3 10c3 0 5 2 5.5 5M21 10c-3 0-5 2-5.5 5"/>`,
    bag: `<path d="M7 3h10v3l1 2v11a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V8l1-2z"/><path d="M12 11.5c1.2 1.4 2 2.4 2 3.5a2 2 0 0 1-4 0c0-1.1.8-2.1 2-3.5z"/>`,
    sliders: `<path d="M4 7h10M18 7h2M4 17h2M10 17h10"/><circle cx="16" cy="7" r="2"/><circle cx="8" cy="17" r="2"/>`,
    plus: `<path d="M12 5v14M5 12h14"/>`,
    minus: `<path d="M5 12h14"/>`,
    left: `<path d="M14.5 6l-6 6 6 6"/>`,
    right: `<path d="M9.5 6l6 6-6 6"/>`,
    down: `<path d="M6 9.5l6 6 6-6"/>`,
    timer: `<circle cx="12" cy="13.5" r="7"/><path d="M12 13.5V10M10 3h4"/>`,
    home: `<path d="M4 11l8-7 8 7v8a1 1 0 0 1-1 1h-4v-6H9v6H5a1 1 0 0 1-1-1z"/>`,
    cal: `<rect x="4" y="5" width="16" height="15" rx="2.5"/><path d="M4 10h16M8 3v4M16 3v4"/>`,
    trend: `<path d="M4 20h16"/><path d="M5 15l4-4 3 3 6-7"/>`,
    close: `<path d="M6 6l12 12M18 6L6 18"/>`,
  } as const;
  export type IconName = keyof typeof PATHS;
</script>

<script lang="ts">
  let { name }: { name: IconName } = $props();
</script>

<svg class="i" viewBox="0 0 24 24" aria-hidden="true">{@html PATHS[name]}</svg>
