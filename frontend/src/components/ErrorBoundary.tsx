import { Component, type ReactNode } from "react";

interface Props {
  children: ReactNode;
  /** Changing this value (e.g. the path) clears the error and renders the children again. */
  resetKey?: string;
}

/**
 * A page that crashes, or a page file that cannot be downloaded, shows a message and a
 * reload button instead of a blank screen. Reloading keeps the offline queue (IndexedDB).
 */
export class ErrorBoundary extends Component<Props, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidUpdate(prev: Props) {
    if (this.state.failed && prev.resetKey !== this.props.resetKey) this.setState({ failed: false });
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div role="alert" className="surface mx-auto my-6 flex max-w-sm flex-col gap-3 rounded-xl border p-4 text-sm">
        <h2 className="text-base font-semibold">เปิดหน้านี้ไม่สำเร็จ</h2>
        <p>ลองโหลดใหม่ ถ้าไม่มีอินเทอร์เน็ตให้รอสัญญาณกลับมาก่อน</p>
        <p className="text-[var(--text-muted)]">รายการที่ยืนยันแล้วและรอส่งในเครื่องนี้ไม่หาย</p>
        <button
          type="button"
          onClick={() => window.location.reload()}
          className="min-h-11 rounded-lg bg-status-borrowed px-3 font-medium text-white"
        >
          โหลดใหม่
        </button>
        <a href="/" className="flex min-h-11 items-center justify-center rounded-lg border px-3">
          กลับหน้าหลัก
        </a>
      </div>
    );
  }
}
