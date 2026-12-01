import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import type { GetServerSideProps } from "next";
import Link from "next/link";

type Payment = { status: string; amountSatang: number; checkoutUrl: string | null; mode: string };

const pending = ["CREATED", "PROCESSING", "REQUIRES_ACTION"];
const statusLabels: Record<string, string> = {
  CREATED: "กำลังสร้างรายการ",
  PROCESSING: "รอ Me-Coin ยืนยันการชำระเงิน",
  REQUIRES_ACTION: "รอชำระเงิน",
  SUCCEEDED: "ยืนยันการชำระเงินแล้ว",
  FAILED: "การชำระเงินไม่สำเร็จ",
  EXPIRED: "รายการหมดอายุ",
  CANCELLED: "ยกเลิกรายการแล้ว",
  PARTIALLY_REFUNDED: "คืนเงินบางส่วนแล้ว",
  REFUNDED: "คืนเงินแล้ว",
  DISPUTED: "รายการอยู่ระหว่างตรวจสอบข้อโต้แย้ง",
};

export const getServerSideProps: GetServerSideProps = async ({ query, res }) => {
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("Cache-Control", "private, no-store");
  return { props: {
    intent: typeof query.intent === "string" ? query.intent : null,
    enabled: process.env.DONATIONS_ENABLED === "true",
    sandbox: process.env.ME_COIN_MODE === "sandbox",
  } };
};

export default function Donate({ intent, enabled, sandbox }: {
  intent: string | null; enabled: boolean; sandbox: boolean;
}) {
  const [amount, setAmount] = useState("100");
  const [payment, setPayment] = useState<Payment | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const request = useRef<{ id: string; amount: string } | null>(null);

  useEffect(() => {
    if (!intent) return;
    let timer: ReturnType<typeof setTimeout>;
    const controller = new AbortController();
    async function refresh() {
      try {
        const response = await fetch(`/api/donations?intent=${encodeURIComponent(intent!)}`, {
          signal: controller.signal,
        });
        const body = await response.json();
        if (!response.ok) {
          setError(body.error);
          if (response.status >= 500) timer = setTimeout(refresh, 7000);
          return;
        }
        setError("");
        setPayment(body);
        if (pending.includes(body.status)) timer = setTimeout(refresh, 5000);
      } catch {
        if (!controller.signal.aborted) {
          setError("ตรวจสอบสถานะไม่ได้ กำลังลองใหม่");
          timer = setTimeout(refresh, 7000);
        }
      }
    }
    void refresh();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [intent]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      if (!request.current || request.current.amount !== amount) {
        request.current = { id: crypto.randomUUID(), amount };
      }
      const response = await fetch("/api/donations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: request.current.id, amountSatang: Math.round(Number(amount) * 100) }),
      });
      const body = await response.json();
      if (!response.ok) {
        setError(body.error);
      } else {
        window.location.assign(body.checkoutUrl || `/donate?intent=${request.current.id}`);
        return;
      }
    } catch {
      setError("ติดต่อระบบชำระเงินไม่ได้ กรุณาลองอีกครั้ง");
    }
    setBusy(false);
  }

  return (
    <main className="min-h-screen bg-gray-900 text-white p-6 grid place-items-center">
      <section className="w-full max-w-lg rounded-2xl border border-gray-700 bg-gray-800 p-7 space-y-5">
        <Link href="/" className="text-purple-300">← หน้าแรก</Link>
        <h1 className="text-2xl font-bold">สนับสนุน ME PROMPT TECHNOLOGY</h1>
        <p className="text-gray-300">ชำระผ่าน Me-Coin ด้วยบัตรหรือ PromptPay</p>
        {(sandbox || payment?.mode === "sandbox") &&
          <p className="rounded-lg bg-amber-950 p-3 text-amber-200">โหมดทดสอบ ไม่มีการเรียกเก็บเงินจริง</p>}
        {error && <p role="alert" className="text-red-300">{error}</p>}
        {intent ? (
          <div aria-live="polite" className="space-y-4">
            {payment ? <>
              <p>{statusLabels[payment.status] || "กำลังตรวจสอบรายการ"}</p>
              <p>{new Intl.NumberFormat("th-TH", { style: "currency", currency: "THB" }).format(payment.amountSatang / 100)}</p>
              {payment.checkoutUrl && <a href={payment.checkoutUrl} className="block text-purple-300">เปิดหน้าชำระเงินอีกครั้ง</a>}
              {payment.status === "CREATED" && <p>หากรายการยังไม่พร้อม ให้ย้อนกลับไปลองส่งคำขอเดิมอีกครั้ง</p>}
            </> : !error && <p>กำลังตรวจสอบสถานะการชำระเงิน</p>}
            <Link href="/donate" className="block text-purple-300">เริ่มรายการใหม่</Link>
          </div>
        ) : enabled ? (
          <form onSubmit={submit} className="space-y-4">
            <label className="block" htmlFor="amount">ยอดสนับสนุน (บาท)</label>
            <input id="amount" type="number" required min="10" max="999999.99" step="0.01"
              value={amount} onChange={(event) => setAmount(event.target.value)}
              className="block w-full bg-gray-900 border border-gray-600 rounded-lg p-3" />
            <button disabled={busy} className="rounded-full bg-purple-600 px-6 py-3 font-semibold disabled:opacity-50">
              {busy ? "กำลังเปิดหน้าชำระเงิน…" : "ชำระผ่าน Me-Coin"}
            </button>
          </form>
        ) : <p>ขณะนี้ยังไม่เปิดรับชำระเงิน</p>}
      </section>
    </main>
  );
}
