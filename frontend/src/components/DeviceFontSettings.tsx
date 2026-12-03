import { CollapsibleSection } from "@/components/CollapsibleSection";
import { useEffect, useState } from "react";

import { saveFontPreference } from "@/services/preferences";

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
  const [status, setStatus] = useState<"idle" | "saved" | "local">("idle");
  useEffect(() => applyDeviceFont(pref), [pref]);

  const weights = allowedWeights(pref.thai, pref.latin);
  const update = (next: Partial<DeviceFont>) => {
    const merged = { ...pref, ...next };
    merged.weight = clampWeight(merged.weight, allowedWeights(merged.thai, merged.latin));
    setPref(merged);
    setStatus("idle");
  };
  const save = async () => {
    saveDeviceFont(pref);
    try {
      await saveFontPreference(pref);
      setStatus("saved");
    } catch {
      setStatus("local");
    }
  };
  const reset = async () => {
    clearDeviceFont();
    setPref({ ...DEFAULT_DEVICE_FONT });
    try {
      await saveFontPreference(null);
      setStatus("saved");
    } catch {
      setStatus("local");
    }
  };

  return (
    <CollapsibleSection id="device-font" title="ฟอนต์ตัวอักษร" hint="บันทึกตามบัญชีผู้ใช้">
      <p className="text-xs text-[var(--text-muted)]">
        เลือกแล้วกด "บันทึก" เพื่อใช้กับบัญชีนี้ทุกเครื่อง ถ้าโหลดฟอนต์ไม่ได้ (ออฟไลน์) จะใช้ฟอนต์เริ่มต้น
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

      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={() => void save()} className="self-start rounded-lg border border-[var(--border)] px-3 py-1.5 text-sm">
          บันทึก
        </button>
        <button type="button" onClick={() => void reset()} className="self-start rounded-lg border border-[var(--border)] px-3 py-1.5 text-sm">
          รีเซ็ต
        </button>
        <span role="status" className="text-xs text-[var(--text-muted)]">
          {status === "saved" ? "บันทึกแล้ว" : status === "local" ? "บันทึกในเครื่องนี้แล้ว (เชื่อมต่อเซิร์ฟเวอร์ไม่ได้)" : ""}
        </span>
      </div>
    </CollapsibleSection>
  );
}
