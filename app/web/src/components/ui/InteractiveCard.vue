<script setup lang="ts">
import {motion} from 'motion-v';

withDefaults(
  defineProps<{
    delay?: number;
    interactive?: boolean;
  }>(),
  {
    delay: 0,
    interactive: true,
  }
);

function onPointerMove(event: PointerEvent) {
  const el = event.currentTarget as HTMLElement | null;
  if (!el) return;
  const rect = el.getBoundingClientRect();
  el.style.setProperty('--mx', `${event.clientX - rect.left}px`);
  el.style.setProperty('--my', `${event.clientY - rect.top}px`);
}
</script>

<template>
  <motion.article
    class="card"
    :class="{'card-interactive': interactive}"
    :initial="{opacity: 0, y: 12}"
    :animate="{opacity: 1, y: 0}"
    :while-hover="interactive ? {y: -2} : undefined"
    :transition="{
      opacity: {duration: 0.24, delay},
      y: {type: 'spring', stiffness: 360, damping: 28, delay},
    }"
    @pointermove="interactive ? onPointerMove($event) : undefined"
  >
    <slot />
  </motion.article>
</template>
