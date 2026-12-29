<script lang="ts" module>
  const paths = {
    check: 'M5 12.5l4.5 4.5L19 7.5',
    back: 'M15 5l-7 7 7 7',
    next: 'M9 5l7 7-7 7',
    down: 'M5 9l7 7 7-7',
    share: 'M12 15V4m0 0L8 8m4-4 4 4M5 13v5a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-5',
    people: 'M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM3 20c0-3.3 2.7-5.5 6-5.5s6 2.2 6 5.5M16 4.5a3.5 3.5 0 0 1 0 6M17.5 15c2.1.7 3.5 2.5 3.5 5',
    file: 'M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8zM14 3v5h5',
    up: 'M5 15l7-7 7 7',
    close: 'M6 6l12 12M18 6L6 18',
    download: 'M12 4v11m0 0 4-4m-4 4-4-4M5 20h14',
    external: 'M8 16L18 6M10 6h8v8',
    moon: 'M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z',
    sun: 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41',
    settings: 'M4 7h9m4 0h3M4 17h3m4 0h9M15 4.5v5M9 14.5v5',
  } as const;
  export type IconName = keyof typeof paths;
</script>

<script lang="ts">
  /** Decorative: next to a text label, or in a button that has an `aria-label` and a `data-tip`. */
  let { name, class: cls = 'h-5 w-5' }: { name: IconName; class?: string } = $props();
</script>

<svg viewBox="0 0 24 24" class="shrink-0 {cls}" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d={paths[name]} /></svg>
