import { useEffect, useState } from 'react';
import { AccessibilityInfo } from 'react-native';

/** True while the system asks for reduced motion. It starts true, so nothing moves before the setting is known. */
export function useReduceMotion() {
  const [reduceMotion, setReduceMotion] = useState(true);
  useEffect(() => {
    let active = true;
    const update = (preference: boolean) => {
      if (active) setReduceMotion(preference);
    };
    void AccessibilityInfo.isReduceMotionEnabled().then(update, () => update(true));
    const subscription = AccessibilityInfo.addEventListener('reduceMotionChanged', update);
    return () => {
      active = false;
      subscription?.remove();
    };
  }, []);
  return reduceMotion;
}
