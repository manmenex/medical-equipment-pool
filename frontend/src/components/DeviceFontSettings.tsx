import { useEffect, useState } from "react";

import {
  DEFAULT_DEVICE_FONT,
  FONT_FAMILIES,
  THAI_FAMILIES,
  allowedWeights,
  applyDeviceFont,
  clampWeight,
  clearDeviceFont,
  loadDeviceFont,
  saveDeviceFont,
  type DeviceFont,
} from "@/lib/deviceFont";

const WEIGHT_NAMES: Record<number, string> = {
  100: "Thin",
  200: "ExtraLight",
  300: "Light",
  400: "Regular",
  500: "Medium",
  600: "SemiBold",
  700: "Bold",
  800: "ExtraBold",
  900: "Black",
};

export function DeviceFontSettings() {
  const [pref, setPref] = useState<DeviceFont>(() => loadDeviceFont());
  useEffect(() => applyDeviceFont(pref), [pref]);

  const weights = allowedWeights(pref.thai, pref.latin);
  const update = (next: Partial<DeviceFont>) => {
    const merged = { ...pref, ...next };
    merged.weight = clampWeight(merged.weight, allowedWeights(merged.thai, merged.latin));
    setPref(merged);
    saveDeviceFont(merged);
  };
  const reset = () => {
    clearDeviceFont();
    setPref({ ...DEFAULT_DEVICE_FONT });
  };

  return (
    <section aria-labelledby="device-font-heading" className="surface flex flex-col gap-3 rounded-xl border p-4">
      <h2 id="device-font-heading" className="text-sm font-medium">
        ฟอนต์ตัวอักษร
      </h2>
      <p className="text-xs text-[var(--text-muted)]">
        ใช้กับอุปกรณ์เครื่องนี้เท่านั้น ถ้าโหลดฟอนต์ไม่ได้ (ออฟไลน์) จะใช้ฟอนต์เริ่มต้น
      </p>

      <label className="flex flex-col gap-1 text-sm">
        ฟอนต์ภาษาไทย
        <select value={pref.thai ?? ""} onChange={(e) => update({ thai: e.target.value || null })}>
          <option value="">ค่าเริ่มต้น</option>
          {THAI_FAMILIES.map((f) => (
            <option key={f.name} value={f.name}>
              {f.name}
            </option>
          ))}
        </select>
      </label>

      <label className="flex flex-col gap-1 text-sm">
        ฟอนต์ภาษาอังกฤษ
        <select value={pref.latin ?? ""} onChange={(e) => update({ latin: e.target.value || null })}>
          <option value="">ค่าเริ่มต้น</option>
          {FONT_FAMILIES.map((f) => (
            <option key={f.name} value={f.name}>
              {f.name}
            </option>
          ))}
        </select>
      </label>

      <label className="flex flex-col gap-1 text-sm">
        น้ำหนักตัวอักษร
        <select value={pref.weight} disabled={weights.length < 2} onChange={(e) => update({ weight: Number(e.target.value) })}>
          {weights.map((w) => (
            <option key={w} value={w}>
              {w} {WEIGHT_NAMES[w]}
            </option>
          ))}
        </select>
      </label>

      <div data-testid="font-preview" className="rounded-lg border border-[var(--border)] p-3">
        <div>ตัวอย่าง: เครื่องวัดความดันโลหิต เตียงผู้ป่วย 0123456789</div>
        <div>Preview: Infusion pump, Ward 5B, BCM-0042</div>
      </div>

      <button type="button" onClick={reset} className="self-start rounded-lg border border-[var(--border)] px-3 py-1.5 text-sm">
        คืนค่าเริ่มต้น
      </button>
    </section>
  );
}
