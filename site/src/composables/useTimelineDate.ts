import { onMounted, onUnmounted, ref } from 'vue';
import { todayDate } from '../lib/timeline';

// The marker follows local calendar days. Adding 24 hours would drift on DST changes.
export function useTimelineDate() {
  const date = ref(todayDate());
  let timer: ReturnType<typeof setTimeout> | undefined;
  function refresh() {
    clearTimeout(timer);
    if (document.hidden) return;
    date.value = todayDate();
    const now = new Date();
    const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
    timer = setTimeout(refresh, midnight.getTime() - now.getTime());
  }
  onMounted(() => {
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('focus', refresh);
    refresh();
  });
  onUnmounted(() => {
    clearTimeout(timer);
    document.removeEventListener('visibilitychange', refresh);
    window.removeEventListener('focus', refresh);
  });
  return date;
}
