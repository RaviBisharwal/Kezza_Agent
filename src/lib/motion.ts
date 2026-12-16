import { useSyncExternalStore } from 'react';
import { AccessibilityInfo } from 'react-native';

// Read once and shared, so a button or card that appears later starts with the right value.
let reduceMotion: boolean | undefined;
let watching = false;
const listeners = new Set<() => void>();

function update(preference: boolean) {
  reduceMotion = preference;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (!watching) {
    watching = true;
    void AccessibilityInfo.isReduceMotionEnabled().then(update, () => update(true));
    AccessibilityInfo.addEventListener('reduceMotionChanged', update);
  }
  return () => { listeners.delete(listener); };
}

/** Whether the system asks for reduced motion, or undefined until the setting is known. */
export function useMotionPreference() {
  return useSyncExternalStore(subscribe, () => reduceMotion, () => undefined);
}

/** True while the system asks for reduced motion. It starts true, so nothing moves before the setting is known. */
export function useReduceMotion() {
  return useMotionPreference() ?? true;
}
