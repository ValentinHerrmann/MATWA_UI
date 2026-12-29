<script lang="ts">
  /** What is wrong with the field above, which refers to it with `aria-describedby="{id}-error"`. */
  let { text, id }: { text: string | null; id: string } = $props();
</script>

{#if text}<p id="{id}-error" class="mt-1 text-sm text-red-700 dark:text-red-400" role="alert">{text}</p>{/if}
