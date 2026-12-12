import createQrCode from 'qrcode-generator';
import { useMemo } from 'react';
import { View } from 'react-native';

// Scanners expect dark modules on a light background, so these stay fixed in dark mode too.
const LIGHT = '#FFFFFF';
const DARK = '#000000';
const QUIET_ZONE = 4;

type Run = { dark: boolean; length: number };

/** Each row of the QR matrix as runs of dark and light modules, so a row needs a few views instead of one per module. */
function qrRows(value: string): Run[][] {
  const code = createQrCode(0, 'M');
  code.addData(value);
  code.make();
  const count = code.getModuleCount();
  return Array.from({ length: count }, (_, row) => {
    const runs: Run[] = [];
    for (let column = 0; column < count; column++) {
      const dark = code.isDark(row, column);
      const last = runs.at(-1);
      if (last && last.dark === dark) last.length += 1;
      else runs.push({ dark, length: 1 });
    }
    return runs;
  });
}

/** A scannable QR code drawn with plain views, at most `size` points wide. Modules use whole points to avoid seams. */
export function QrCode({ value, size = 220, label }: { value: string; size?: number; label: string }) {
  const rows = useMemo(() => qrRows(value), [value]);
  const cell = Math.max(1, Math.floor(size / (rows.length + QUIET_ZONE * 2)));
  const side = cell * (rows.length + QUIET_ZONE * 2);
  return (
    <View accessible accessibilityRole="image" accessibilityLabel={label} style={{ width: side, height: side, padding: cell * QUIET_ZONE, backgroundColor: LIGHT, borderRadius: cell * 2 }}>
      {rows.map((runs, row) => (
        <View key={row} style={{ flexDirection: 'row', height: cell }}>
          {runs.map((run, index) => (
            <View key={index} style={{ width: run.length * cell, height: cell, backgroundColor: run.dark ? DARK : LIGHT }} />
          ))}
        </View>
      ))}
    </View>
  );
}
