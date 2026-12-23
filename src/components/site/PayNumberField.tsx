import { CheckCircle2 } from "lucide-react";
import type { InputHTMLAttributes } from "react";
import { fill } from "@/i18n/fill";
import { useLang } from "@/i18n/LanguageProvider";
import { toPalmPhone, walletById, walletForPhone, type WalletId } from "@/lib/palmpesa";

export type PayNumberCheck = { ok: true; wallet: WalletId; label: string } | { ok: false; reason: "invalid" | "unknown" };

/** A mobile money number and the network it belongs to. The customer never picks the network. */
export function checkPayNumber(raw: string): PayNumberCheck {
  if (!toPalmPhone(raw)) return { ok: false, reason: "invalid" };
  const wallet = walletForPhone(raw);
  const found = wallet ? walletById(wallet) : null;
  if (!wallet || !found) return { ok: false, reason: "unknown" };
  return { ok: true, wallet, label: found.label };
}

/** Phone input that shows which network the PIN prompt will come from. */
export function PayNumberField({
  id,
  value,
  onChange,
  error,
  placeholder,
  inputProps,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  error?: string | null | undefined;
  placeholder?: string | undefined;
  inputProps?: InputHTMLAttributes<HTMLInputElement>;
}) {
  const { t } = useLang();
  const check = checkPayNumber(value || placeholder || "");
  return (
    <div>
      <label className="field-label" htmlFor={id}>
        {t.checkout.phone}
      </label>
      <input
        id={id}
        type="tel"
        inputMode="tel"
        autoComplete="tel"
        className="field-input"
        placeholder={placeholder ?? "07XX XXX XXX"}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-invalid={Boolean(error)}
        aria-describedby={`${id}-note`}
        {...inputProps}
      />
      <p id={`${id}-note`} className="mt-1.5 text-xs" aria-live="polite">
        {error ? (
          <span className="field-error !mt-0">{error}</span>
        ) : check.ok ? (
          <span className="inline-flex items-center gap-1 font-semibold text-success">
            <CheckCircle2 className="h-3.5 w-3.5" />
            {fill(t.checkout.networkDetected, { network: check.label })}
          </span>
        ) : check.reason === "unknown" ? (
          <span className="text-danger">{t.checkout.networkUnknown}</span>
        ) : (
          <span className="text-muted-foreground">{t.checkout.phoneHint}</span>
        )}
      </p>
    </div>
  );
}
